// Payment provider callbacks. These are unauthenticated: every driver verifies the
// provider's signature (or re-queries the provider) before anything is credited.
import { Router } from 'express';
import { get } from '../db.js';
import { DRIVERS } from '../gateways.js';
import { completeDeposit } from '../banking.js';
import { ah } from '../util.js';

const r = Router();

/** Generic amount/currency check against what we asked the customer to pay. */
function amountMatches(dep, out) {
  if (out.currency && String(out.currency).toUpperCase() !== String(dep.method_currency).toUpperCase()) return false;
  if (out.amount !== undefined && out.amount !== null && Math.round(Number(out.amount) * 100) < dep.final_amount) return false;
  return true;
}

r.all('/ipn/:code', ah(async (req, res) => {
  const code = req.params.code;
  const driver = DRIVERS[code];
  const g = get("SELECT * FROM gateways WHERE code = ? AND type = 'auto'", code);
  if (!driver?.ipn || !g) return res.status(404).type('text').send('unknown gateway');
  let out;
  try {
    out = await driver.ipn(req, g);
  } catch (e) {
    console.warn(`[ipn:${code}] rejected: ${e.message}`);
    return res.status(400).type('text').send('rejected');
  }
  if (out?.paid && out.trx) {
    const dep = get('SELECT * FROM deposits WHERE trx = ? AND gateway_id = ?', String(out.trx), g.id);
    if (!dep) console.warn(`[ipn:${code}] unknown deposit ${out.trx}`);
    else if (dep.status === 0) {
      const ok = out.check ? out.check(dep) : amountMatches(dep, out);
      if (ok) completeDeposit(dep.id);
      else console.warn(`[ipn:${code}] amount/currency mismatch for ${dep.trx}`);
    }
  }
  res.status(200).type('text').send(out?.reply ?? 'OK');
}));

/** Some providers (e.g. Paytm) POST the customer back to us; bounce them to the React callback page. */
r.all('/gateway-return/:trx', (req, res) => {
  const base = process.env.CLIENT_URL || `${req.protocol}://${req.get('host')}`;
  res.redirect(302, `${base}/user/deposit/callback?trx=${encodeURIComponent(req.params.trx)}`);
});

export default r;
