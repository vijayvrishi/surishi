import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { api } from "../api/client";

const AuthContext = createContext(null);

const ADMIN_ROLES = new Set(["marketing_head", "marketing_deputy_head", "chairman"]);
const USER_MANAGER_ROLES = new Set(["chairman"]);
// Roles that may create tasks and upload task sheets (admins + CEO)
const TASK_CREATOR_ROLES = new Set([...ADMIN_ROLES, "ceo"]);
// Roles that see Profit & Loss: the chairman in full; the others profit/loss only
const PNL_ROLES = new Set([...USER_MANAGER_ROLES, "ceo", "general_manager", "marketing_head"]);
// Roles that post and read review-meeting minutes (and see the AI's notes in Employee Review)
const MEETING_ROLES = new Set(["chairman", "ceo", "hr"]);

// Used only if the features call fails; Employee Review, P&L and Review Meetings stay hidden until the server says otherwise
const ALL_FEATURES = ["dashboard", "performance", "reports", "company"];

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem("surishi_user");
    return raw ? JSON.parse(raw) : null;
  });
  const [features, setFeatures] = useState(ALL_FEATURES);
  const [loading, setLoading] = useState(true);

  const loadFeatures = useCallback(() => {
    return api
      .get("/me/features")
      .then((res) => setFeatures(res.data.features || ALL_FEATURES))
      .catch(() => setFeatures(ALL_FEATURES));
  }, []);

  useEffect(() => {
    const token = localStorage.getItem("surishi_token");
    if (!token) {
      setLoading(false);
      return;
    }
    Promise.all([api.get("/auth/me").then((res) => {
      setUser(res.data);
      localStorage.setItem("surishi_user", JSON.stringify(res.data));
    }), loadFeatures()])
      .catch(() => {
        localStorage.removeItem("surishi_token");
        localStorage.removeItem("surishi_user");
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [loadFeatures]);

  const login = useCallback(async (email, password) => {
    const res = await api.post("/auth/login", { email, password });
    localStorage.setItem("surishi_token", res.data.access_token);
    localStorage.setItem("surishi_user", JSON.stringify(res.data.user));
    setUser(res.data.user);
    await loadFeatures();
    return res.data.user;
  }, [loadFeatures]);

  const register = useCallback(async (payload) => {
    const res = await api.post("/auth/register", payload);
    // Registration no longer auto-authenticates — new accounts are "pending"
    // until an Admin approves them, so no token/user is issued here.
    return res.data;
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("surishi_token");
    localStorage.removeItem("surishi_user");
    setUser(null);
  }, []);

  const isAdmin = !!user && ADMIN_ROLES.has(user.role);
  const isUserManager = !!user && USER_MANAGER_ROLES.has(user.role);
  // Roles that may have these pages, and only while Feature Access has them on
  const canSeePnl = !!user && PNL_ROLES.has(user.role) && (user.role === "chairman" || features.includes("pnl"));
  const canSeeMeetings = !!user && MEETING_ROLES.has(user.role) && (user.role === "chairman" || features.includes("meetings"));
  const canCreateTasks = !!user && TASK_CREATOR_ROLES.has(user.role);
  const hasFeature = useCallback(
    (f) => !user || user.role === "chairman" || features.includes(f),
    [user, features]
  );

  return (
    <AuthContext.Provider
      value={{ user, setUser, loading, login, register, logout, isAdmin, isUserManager, canSeePnl, canSeeMeetings, canCreateTasks, features, hasFeature, loadFeatures }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export const ROLES = [
  "marketing_head",
  "marketing_deputy_head",
  "product_executive",
  "general_manager",
  "ceo",
  "chairman",
  "agm",
  "business_manager",
  "kam",
  "hr",
];

export const ROLE_LABELS = {
  marketing_head: "Marketing Head",
  marketing_deputy_head: "Marketing Deputy Head",
  product_executive: "Product Executive",
  general_manager: "General Manager",
  ceo: "CEO",
  chairman: "Chairman",
  agm: "AGM",
  business_manager: "Business Manager",
  kam: "KAM",
  hr: "HR",
};
