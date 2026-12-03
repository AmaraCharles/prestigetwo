import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import './styles.css';
import { AppProvider } from './app.jsx';
import { DevInbox } from './devInbox.jsx';
import { UserArea, AdminArea, StaffArea } from './layout.jsx';
import { PublicLayout, Home, Login, Register, Forgot } from './pages/public.jsx';
import { Plans, CmsPage, Branches, Contact } from './pages/publicPages.jsx';
import { UserLayout, Dashboard, Transactions, Authorize, Profile, Security, Kyc, Notifications, Referrals } from './pages/user.jsx';
import {
  Deposit, DepositManual, DemoPay, DepositCallback, CryptoPay, CardPay, DepositHistory, Withdraw, WithdrawHistory, Beneficiaries, OwnTransfer,
  OtherTransfer, WireTransfer, TransferHistory, DpsPage, DpsDetail, FdrPage, FdrDetail, LoansPage, LoanDetail, Tickets, NewTicket, TicketView,
} from './pages/userMoney.jsx';
import { AdminLayout, AdminDashboard, Users, UserDetail, KycForm, AdminProfile, AdminNotifications } from './pages/admin.jsx';
import {
  Deposits, Withdrawals, Transfers, Gateways, WithdrawMethods, OtherBanks, DpsPlans, FdrPlans, LoanPlans,
  DpsAccounts, FdrAccounts, LoanAccounts, Branches as AdminBranches, Staff, Admins, Roles,
} from './pages/adminOps.jsx';
import {
  GeneralSettings, TransferSettings, ReferralSettings, NotificationSettings, FrontendContent, Pages, Languages, Reports,
  AdminTickets, AdminTicket, Subscribers, Cron, SystemInfo,
} from './pages/adminSys.jsx';
import {
  StaffLayout, StaffDashboard, StaffDeposit, StaffWithdraw, StaffAccounts, StaffAccount, StaffOpenAccount,
  StaffDeposits, StaffWithdrawals, StaffTransactions, StaffProfile,
} from './pages/staff.jsx';

/** Routes with an optional /:id child that opens the detail modal. */
const withId = (path, el) => [<Route key={path} path={path} element={el} />, <Route key={`${path}/:id`} path={`${path}/:id`} element={el} />];

function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<Home />} />
        <Route path="plans" element={<Plans />} />
        <Route path="branches" element={<Branches />} />
        <Route path="contact" element={<Contact />} />
        <Route path="p/:slug" element={<CmsPage />} />
      </Route>
      <Route path="login" element={<Login guard="user" />} />
      <Route path="register" element={<Register />} />
      <Route path="forgot/:guard" element={<Forgot />} />
      <Route path="admin/login" element={<Login guard="admin" />} />
      <Route path="staff/login" element={<Login guard="staff" />} />

      <Route path="user" element={<UserArea />}>
        <Route path="authorize" element={<Authorize />} />
        <Route element={<UserLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="transactions" element={<Transactions />} />
          <Route path="profile" element={<Profile />} />
          <Route path="security" element={<Security />} />
          <Route path="kyc" element={<Kyc />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="referrals" element={<Referrals />} />
          <Route path="deposit" element={<Deposit />} />
          <Route path="deposit/history" element={<DepositHistory />} />
          <Route path="deposit/manual/:trx" element={<DepositManual />} />
          <Route path="deposit/demo/:trx" element={<DemoPay />} />
          <Route path="deposit/callback" element={<DepositCallback />} />
          <Route path="deposit/crypto/:trx" element={<CryptoPay />} />
          <Route path="deposit/card/:trx" element={<CardPay />} />
          <Route path="withdraw" element={<Withdraw />} />
          <Route path="withdraw/history" element={<WithdrawHistory />} />
          <Route path="beneficiaries" element={<Beneficiaries />} />
          <Route path="transfer/own" element={<OwnTransfer />} />
          <Route path="transfer/other" element={<OtherTransfer />} />
          <Route path="transfer/wire" element={<WireTransfer />} />
          <Route path="transfer/history" element={<TransferHistory />} />
          <Route path="dps" element={<DpsPage />} />
          <Route path="dps/:id" element={<DpsDetail />} />
          <Route path="fdr" element={<FdrPage />} />
          <Route path="fdr/:id" element={<FdrDetail />} />
          <Route path="loans" element={<LoansPage />} />
          <Route path="loans/:id" element={<LoanDetail />} />
          <Route path="tickets" element={<Tickets />} />
          <Route path="tickets/new" element={<NewTicket />} />
          <Route path="tickets/:ticket" element={<TicketView />} />
        </Route>
      </Route>

      <Route path="admin" element={<AdminArea />}>
        <Route element={<AdminLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<AdminDashboard />} />
          <Route path="profile" element={<AdminProfile />} />
          <Route path="notifications" element={<AdminNotifications />} />
          <Route path="users" element={<Users />} />
          <Route path="users/:id" element={<UserDetail />} />
          <Route path="kyc" element={<Users preset="kyc_pending" />} />
          <Route path="kyc/form" element={<KycForm />} />
          {withId('deposits', <Deposits />)}
          {withId('withdrawals', <Withdrawals />)}
          {withId('transfers', <Transfers />)}
          {withId('dps', <DpsAccounts />)}
          {withId('fdr', <FdrAccounts />)}
          {withId('loans', <LoanAccounts />)}
          <Route path="gateways" element={<Gateways />} />
          <Route path="withdraw-methods" element={<WithdrawMethods />} />
          <Route path="other-banks" element={<OtherBanks />} />
          <Route path="transfer-settings" element={<TransferSettings />} />
          <Route path="dps-plans" element={<DpsPlans />} />
          <Route path="fdr-plans" element={<FdrPlans />} />
          <Route path="loan-plans" element={<LoanPlans />} />
          <Route path="branches" element={<AdminBranches />} />
          <Route path="staff" element={<Staff />} />
          <Route path="admins" element={<Admins />} />
          <Route path="roles" element={<Roles />} />
          <Route path="settings" element={<GeneralSettings />} />
          <Route path="referral" element={<ReferralSettings />} />
          <Route path="notification-settings" element={<NotificationSettings />} />
          <Route path="frontend" element={<FrontendContent />} />
          <Route path="pages" element={<Pages />} />
          <Route path="languages" element={<Languages />} />
          <Route path="reports" element={<Reports />} />
          <Route path="tickets" element={<AdminTickets />} />
          <Route path="tickets/:id" element={<AdminTicket />} />
          <Route path="subscribers" element={<Subscribers />} />
          <Route path="cron" element={<Cron />} />
          <Route path="system" element={<SystemInfo />} />
        </Route>
      </Route>

      <Route path="staff" element={<StaffArea />}>
        <Route element={<StaffLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<StaffDashboard />} />
          <Route path="deposit" element={<StaffDeposit />} />
          <Route path="withdraw" element={<StaffWithdraw />} />
          <Route path="accounts" element={<StaffAccounts />} />
          <Route path="accounts/new" element={<StaffOpenAccount />} />
          <Route path="accounts/:id" element={<StaffAccount />} />
          <Route path="deposits" element={<StaffDeposits />} />
          <Route path="withdrawals" element={<StaffWithdrawals />} />
          <Route path="transactions" element={<StaffTransactions />} />
          <Route path="profile" element={<StaffProfile />} />
        </Route>
      </Route>
      <Route path="*" element={<div className="auth-wrap"><div className="card card-b">Page not found. <a href="/">Go home</a></div></div>} />
    </Routes>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AppProvider><App /><DevInbox /></AppProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
