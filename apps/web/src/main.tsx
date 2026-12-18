import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
// 글자 범위별 조각(dynamic-subset)은 처음 보는 글자마다 조각을 받고, 받을 때마다 문서 전체를
// 다시 배치해 큰 ERD에서 이동·드래그가 끊긴다. 한 파일로 한 번만 받는다
import 'pretendard/dist/web/variable/pretendardvariable.css';
import { AuthProvider, RequireAuth } from './auth';
import { Layout } from './components/Layout';
import { MaintenanceGate } from './components/MaintenanceGate';
import { UpgradeDialog } from './components/UpgradeDialog';
import { AiConnectPage } from './pages/AiConnectPage';
import { BillingPage } from './pages/BillingPage';
import { BillingReturnPage } from './pages/BillingReturnPage';
import { LibraryPage } from './pages/LibraryPage';
import { AdminLayout } from './pages/admin/AdminLayout';
import { AdminMaintenance } from './pages/admin/AdminMaintenance';
import { AdminOverview } from './pages/admin/AdminOverview';
import { AdminPlans } from './pages/admin/AdminPlans';
import { AdminReports } from './pages/admin/AdminReports';
import { AdminSales } from './pages/admin/AdminSales';
import { AdminUser } from './pages/admin/AdminUser';
import { AdminUsers } from './pages/admin/AdminUsers';
import { ThemeProvider } from './components/ThemeProvider';
import { DiagramEditorPage, LocalEditorPage } from './editor/EditorPage';
import { EmbedPage } from './editor/EmbedPage';
import { HomePage } from './pages/HomePage';
import { PrivacyPage, TermsPage } from './pages/LegalPages';
import { LandingPage } from './pages/LandingPage';
import { LicensesPage } from './pages/LicensesPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OAuthConsentPage } from './pages/OAuthConsentPage';
import { PricingPage } from './pages/PricingPage';
import { SettingsPage } from './pages/SettingsPage';
import { TeamPage } from './pages/TeamPage';
import { TeamsPage } from './pages/TeamsPage';
import { UserPage } from './pages/UserPage';
import './styles.css';

const router = createBrowserRouter([
  // 에디터는 전체 화면을 쓰므로 공통 레이아웃 밖에 둔다
  { path: '/editor', element: <LocalEditorPage /> },
  { path: '/d/:id', element: <DiagramEditorPage /> },
  { path: '/p/:id', element: <EmbedPage /> },
  {
    element: <Layout />,
    children: [
      {
        path: '/',
        element: (
          <RequireAuth guest={<LandingPage />}>
            <HomePage />
          </RequireAuth>
        ),
      },
      { path: '/login', element: <LoginPage /> },
      {
        path: '/settings',
        element: (
          <RequireAuth>
            <SettingsPage />
          </RequireAuth>
        ),
      },
      { path: '/settings/profile', element: <Navigate to="/settings" replace /> },
      {
        path: '/settings/ai',
        element: (
          <RequireAuth>
            <AiConnectPage />
          </RequireAuth>
        ),
      },
      {
        path: '/settings/billing',
        element: (
          <RequireAuth>
            <BillingPage />
          </RequireAuth>
        ),
      },
      {
        path: '/settings/billing/return/:id',
        element: (
          <RequireAuth>
            <BillingReturnPage />
          </RequireAuth>
        ),
      },
      {
        path: '/oauth/authorize',
        element: (
          <RequireAuth>
            <OAuthConsentPage />
          </RequireAuth>
        ),
      },
      {
        path: '/teams',
        element: (
          <RequireAuth>
            <TeamsPage />
          </RequireAuth>
        ),
      },
      {
        path: '/team/:id',
        element: (
          <RequireAuth>
            <TeamPage />
          </RequireAuth>
        ),
      },
      { path: '/pricing', element: <PricingPage /> },
      { path: '/privacy', element: <PrivacyPage /> },
      { path: '/terms', element: <TermsPage /> },
      { path: '/licenses', element: <LicensesPage /> },
      { path: '/library', element: <LibraryPage /> },
      {
        path: '/admin',
        element: (
          <RequireAuth>
            <AdminLayout />
          </RequireAuth>
        ),
        children: [
          { index: true, element: <AdminOverview /> },
          { path: 'users', element: <AdminUsers /> },
          { path: 'users/:id', element: <AdminUser /> },
          { path: 'reports', element: <AdminReports /> },
          { path: 'plans', element: <AdminPlans /> },
          { path: 'sales', element: <AdminSales /> },
          { path: 'maintenance', element: <AdminMaintenance /> },
        ],
      },
      { path: '/u/:publicId', element: <UserPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <AuthProvider>
        <MaintenanceGate>
          <RouterProvider router={router} />
          <UpgradeDialog />
        </MaintenanceGate>
      </AuthProvider>
    </ThemeProvider>
  </StrictMode>,
);

// 오프라인에서도 앱을 열 수 있게(개발 중에는 HMR과 섞이지 않도록 끈다)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js');
}
