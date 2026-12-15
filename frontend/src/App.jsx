import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Register from "./pages/Register";
import Dashboard from "./pages/Dashboard";
import Reviews from "./pages/Reviews";
import MyScorecard from "./pages/MyScorecard";
import TaskDetail from "./pages/TaskDetail";
import Reports from "./pages/Reports";
import Performance from "./pages/Performance";
import ProfitLoss from "./pages/ProfitLoss";
import Profile from "./pages/Profile";
import Company from "./pages/Company";
import Meetings from "./pages/Meetings";
import Users from "./pages/Users";
import { Loader } from "./components/UI";

function PrivateRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="center-page"><Loader /></div>;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function UserManagerRoute({ children }) {
  const { isUserManager, loading } = useAuth();
  if (loading) return <div className="center-page"><Loader /></div>;
  if (!isUserManager) return <Navigate to={firstAllowedPath()} replace />;
  return children;
}

const FEATURE_PATHS = [
  ["dashboard", "/"],
  ["reviews", "/reviews"],
  ["my_review", "/my-review"],
  ["performance", "/performance"],
  ["reports", "/reports"],
  ["company", "/company"],
];

function firstAllowedPath(hasFeature) {
  if (!hasFeature) return "/profile";
  const hit = FEATURE_PATHS.find(([f]) => hasFeature(f));
  return hit ? hit[1] : "/profile";
}

function PnlRoute({ children }) {
  const { canSeePnl, loading } = useAuth();
  if (loading) return <div className="center-page"><Loader /></div>;
  if (!canSeePnl) return <Navigate to={firstAllowedPath()} replace />;
  return children;
}

function MeetingRoute({ children }) {
  const { canSeeMeetings, loading } = useAuth();
  if (loading) return <div className="center-page"><Loader /></div>;
  if (!canSeeMeetings) return <Navigate to={firstAllowedPath()} replace />;
  return children;
}

function FeatureRoute({ feature, children }) {
  const { hasFeature, loading } = useAuth();
  if (loading) return <div className="center-page"><Loader /></div>;
  if (!hasFeature(feature)) return <Navigate to={firstAllowedPath(hasFeature)} replace />;
  return children;
}

// Task records no longer have a page of their own; a task opened from the
// Dashboard or Reports is visible to roles that see either of those
function TaskRoute({ children }) {
  const { hasFeature, loading } = useAuth();
  if (loading) return <div className="center-page"><Loader /></div>;
  if (!hasFeature("dashboard") && !hasFeature("reports")) return <Navigate to={firstAllowedPath(hasFeature)} replace />;
  return children;
}

function PublicRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="center-page"><Loader /></div>;
  if (user) return <Navigate to="/" replace />;
  return children;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
      <Route path="/register" element={<PublicRoute><Register /></PublicRoute>} />
      <Route
        element={
          <PrivateRoute>
            <Layout />
          </PrivateRoute>
        }
      >
        <Route path="/" element={<FeatureRoute feature="dashboard"><Dashboard /></FeatureRoute>} />
        <Route path="/reviews" element={<FeatureRoute feature="reviews"><Reviews /></FeatureRoute>} />
        <Route path="/my-review" element={<FeatureRoute feature="my_review"><MyScorecard /></FeatureRoute>} />
        <Route path="/tasks" element={<Navigate to="/reviews" replace />} />
        <Route path="/tasks/:id" element={<TaskRoute><TaskDetail /></TaskRoute>} />
        <Route path="/reports" element={<FeatureRoute feature="reports"><FeatureRoute feature="reviews"><Reports /></FeatureRoute></FeatureRoute>} />
        <Route path="/performance" element={<FeatureRoute feature="performance"><Performance /></FeatureRoute>} />
        <Route
          path="/pnl"
          element={
            <PnlRoute>
              <ProfitLoss />
            </PnlRoute>
          }
        />
        <Route path="/company" element={<FeatureRoute feature="company"><Company /></FeatureRoute>} />
        <Route path="/meetings" element={<MeetingRoute><Meetings /></MeetingRoute>} />
        <Route path="/profile" element={<Profile />} />
        <Route
          path="/users"
          element={
            <UserManagerRoute>
              <Users />
            </UserManagerRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
