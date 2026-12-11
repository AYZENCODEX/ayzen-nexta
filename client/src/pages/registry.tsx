// Real pages by nav path. Anything not listed here still renders the "Coming in Sxx" placeholder.
import type { ReactElement } from 'react';
import { InternCapacity } from '../components/HierarchyTree';
import UsersTable from '../components/UsersTable';
import AdminAnalyticsPage from './admin/AnalyticsPage';
import AdminApprovalsPage from './admin/ApprovalsPage';
import AdminDashboardPage from './admin/DashboardPage';
import AdminGreenCasesPage from './admin/GreenCasesPage';
import AdminPayrollPage from './admin/PayrollPage';
import AdminPowPage from './admin/PowPage';
import AdminSettingsPage from './admin/SettingsPage';
import VotesPage from './admin/VotesPage';
import CmDashboardPage from './cm/CmDashboardPage';
import CmPowPage from './cm/PowPage';
import CommunityHealthPage from './cm/CommunityHealthPage';
import HrDashboardPage from './hr/HrDashboardPage';
import HrRedDotsPage from './hr/RedDotsPage';
import HrSalaryRunPage from './hr/SalaryRunPage';
import InternDashboardPage from './intern/InternDashboardPage';
import InternSalaryPage from './intern/SalaryPage';
import ItDashboardPage from './it/ItDashboardPage';
import ItPowPage from './it/PowPage';
import ManagerDashboardPage from './manager/ManagerDashboardPage';
import ManagerSalesPage from './manager/SalesPage';
import SeasonsPage from './seasons/SeasonsPage';
import HierarchyPage from './HierarchyPage';
import InternReportsPage from './InternReportsPage';
import InternTasksPage from './InternTasksPage';
import LeadImportPage from './LeadImportPage';
import LeadPoolPage from './LeadPoolPage';
import MyUsersPage from './MyUsersPage';
import ProfilePage from './ProfilePage';
import ReportReviewPage from './ReportReviewPage';
import TaskBoardPage from './TaskBoardPage';
import TeamsPage from './TeamsPage';

export const PAGES: Record<string, ReactElement> = {
  // S05 — people
  '/admin/users': <UsersTable title="Users" />,
  '/hr/people': <UsersTable title="People" />,
  '/manager/interns': <UsersTable title="My interns" fixed={{ role: 'intern' }} headerExtra={<InternCapacity />} />,
  '/it/interns': <UsersTable title="IT interns" fixed={{ role: 'it_intern' }} />,
  // S06 — teams + hierarchy
  '/manager/hierarchy': <HierarchyPage />,
  '/hr/hierarchy': <HierarchyPage />,
  '/admin/hierarchy': <HierarchyPage />,
  '/cm/team': <HierarchyPage title="Team" />,
  '/admin/teams': <TeamsPage />,
  // S07 — intern profile / KYC
  '/intern/profile': <ProfilePage />,
  // S08 — lead import
  '/manager/leads/import': <LeadImportPage />,
  // S09 — lead pool
  '/manager/leads': <LeadPoolPage />,
  // S10 — intern: My Users
  '/intern/users': <MyUsersPage />,
  // S14 — daily report form + review chain (Intern -> Manager -> HR)
  '/intern/reports': <InternReportsPage />,
  '/manager/reports': <ReportReviewPage mode="manager" />,
  '/hr/reports': <ReportReviewPage mode="hr" />,
  // S16 — tasks: intern Task Progress page + manager / HR / IT boards
  '/intern/tasks': <InternTasksPage />,
  '/manager/tasks': <TaskBoardPage />,
  '/hr/tasks': <TaskBoardPage />,
  '/it/tasks': <TaskBoardPage internRole="it_intern" />,
  // S27 — POW
  '/admin/pow': <AdminPowPage />,
  '/cm/pow': <CmPowPage />,
  '/it/pow': <ItPowPage />,
  // S30 — fire votes (CEO approves, weight holders vote)
  '/admin/votes': <VotesPage />,
  // S18 — sales verification (manager)
  '/manager/sales': <ManagerSalesPage />,
  // S19 — intern salary page
  '/intern/salary': <InternSalaryPage />,
  // S20 — payroll run (HR prepares, admin approves / pays)
  '/hr/salary': <HrSalaryRunPage />,
  '/admin/payroll': <AdminPayrollPage />,
  // S21 — intern + manager dashboards
  '/intern': <InternDashboardPage />,
  '/manager': <ManagerDashboardPage />,
  // S22 — HR dashboard, red-dot review, green cases
  '/hr': <HrDashboardPage />,
  '/hr/red-dots': <HrRedDotsPage />,
  '/admin/green-cases': <AdminGreenCasesPage />,
  // S23 — analytics + settings
  '/admin/analytics': <AdminAnalyticsPage />,
  '/admin/settings': <AdminSettingsPage />,
  // S24 — seasons (same page for HR and admin)
  '/hr/seasons': <SeasonsPage />,
  '/admin/seasons': <SeasonsPage />,
  // S26 — approvals
  '/admin/approvals': <AdminApprovalsPage />,
  // S28 — admin-group dashboard (blocks depend on the role)
  '/admin': <AdminDashboardPage />,
  // S29 — CM + IT dashboards; H.T / CIO review IT-intern reports
  '/cm': <CmDashboardPage />,
  '/cm/health': <CommunityHealthPage />,
  '/it': <ItDashboardPage />,
  '/it/reports': <ReportReviewPage mode="manager" />,
};
