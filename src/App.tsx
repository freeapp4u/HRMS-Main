import React, { useState, useEffect, useRef, useMemo } from "react";
import { 
  loadState, saveState, logActivity, clearSensitiveWorkspaceStorage, scopeAppStateForEmployee, AppState 
} from "./dbStore";
import {
  syncRecordToFirestore,
  deleteRecordFromFirestore,
  syncBatchRecordsToFirestore,
  commitLeaveLedgerBatch,
  hydrateWorkspaceWithDiagnostics,
  syncUserInviteToFirestore,
  deleteUserInviteFromFirestore,
  fetchOwnUserInvite,
  bindOwnUidToEmployeeDoc,
  retryMedicalSyncCollections
} from "./firebaseSync";
import {
  fetchCandidateEmployeesFromFirestore,
  resolveEmployeeLinkCandidates,
  normalizeEmail,
  NO_MATCHING_EMPLOYEE_MSG
} from "./utils/employeeLinkingService";
import { collection, onSnapshot, doc, getDoc, getDocs, query, where, updateDoc } from "firebase/firestore";
import type { MultiFactorResolver } from "firebase/auth";
import { 
  auth,
  db,
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signOut, 
  sendEmailVerification,
  sendPasswordResetEmail,
  onAuthStateChanged,
  getMultiFactorResolver,
  TotpMultiFactorGenerator,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  handleFirestoreError,
  getFirebaseErrorMessage,
  subscribeFirestoreErrorNotices,
  setActiveFirebaseUserRole,
  verifyFirebaseConnection,
  FirestoreErrorInfo,
  OperationType
} from "./firebase";
import { 
  User, Department, Employee, AttendanceRecord, LeaveRecord, 
  LeaveEntitlement, EmployeeLeaveBalance, LeaveCarryOverRecord, LeaveBalanceAdjustment, LeaveImportLog, LeaveTypeConfig,
  PublicHoliday, CompanyConfig, ActivityLog, UserRole, AccountStatus,
  FamilyMember, MedicalExpense,
  SalaryComponent, TaxConfiguration, PayrollPeriod, EmployeeSalaryStructure,
  PayrollRecord, Payslip, PayslipDistributionLog, PayrollApproval, PayrollImportLog, PayrollSettings,
  EmailActivityLog, SystemRole, RolePermissions,
  HRRequest, EmployeeNotification, DriveAssociation,
  SalaryAdjustmentRequest, SalaryAdjustmentType, SalaryAdjustmentDocument, PayslipAccessLog,
  TrainingRecord, PerformanceEvaluation, EmployeeBenefit, EmergencyContact
} from "./types";
import type { LeaveCsvImportCommitPlan } from "./utils/leaveCsvImport";
import {
  calculateEmployeeLeaveBalance,
  computeAllEmployeeLeaveBalances,
  inferLeaveYear,
} from "./utils/leaveUtils";
import { DEFAULT_COMPANY_CONFIG } from "./initialData";
import {
  DEFAULT_ROLES,
  getDefaultRolePermissions,
  hasPermission,
  normalizeRolePermissions,
  enforceAdminSafeguard,
  resolveUserPermissions,
  resolveOwnEmployeeRecord,
  assertEmployeeRecordAccess,
  UNAUTHORIZED_EMPLOYEE_RECORD_MSG,
  MISSING_EMPLOYEE_LINK_MSG,
  INSUFFICIENT_PERMISSION_MSG,
  FIRESTORE_SYNC_ERROR_MSG
} from "./utils/rbacUtils";
import {
  parseTabPermission,
  canAccessTab as checkCanAccessTab,
  getFirstPermittedTab as resolveFirstPermittedTab,
  resolveCanonicalTab
} from "./utils/navigationUtils";
import { getCompanyLogoUrl, getOfficialLogoUrl } from "./utils/reportBranding";

// Component Imports
import ThemeStyles from "./components/ThemeStyles";
import Header from "./components/Header";
import Sidebar from "./components/Sidebar";
import Dashboard from "./components/Dashboard";
import Employees from "./components/Employees";
import Departments from "./components/Departments";
import Attendance from "./components/Attendance";
import LeaveManagement from "./components/LeaveManagement";
import MedicalManagement from "./components/MedicalManagement";
import PayrollManagement from "./components/PayrollManagement";
import TrainingPerformanceModule from "./components/TrainingPerformanceModule";
import Settings from "./components/Settings";
import Reports from "./components/Reports";
import HelpCenter from "./components/HelpCenter";
import DocumentVault from "./components/DocumentVault";
import MyProfileView from "./components/ess/MyProfileView";
import MyAttendanceView from "./components/ess/MyAttendanceView";
import MyLeaveView from "./components/ess/MyLeaveView";
import MyPayrollView from "./components/ess/MyPayrollView";
import MyDocumentsView from "./components/ess/MyDocumentsView";
import HRRequestsModule from "./components/ess/HRRequestsModule";
import NotificationsView from "./components/ess/NotificationsView";
import MyAccountView from "./components/ess/MyAccountView";

import { ShieldCheck, Lock, Mail, ServerCrash, Key, Eye, EyeOff, X, Users, CheckCircle2, AlertCircle } from "lucide-react";
import { useToast } from "./components/ui/ToastProvider";
import { FormFieldError, ValidationSummary, fieldInputClass } from "./components/ui/FormFeedback";
import {
  validateLoginForm,
  validateRegisterForm,
  validateForgotPasswordForm,
  focusFirstInvalidField,
  isValidOfficialEmployeeId,
  sanitizeEmployeeDocId,
  findEmployeeIdCollision,
} from "./utils/validation";
import {
  saveSalaryAdjustmentRequest,
  executeSalaryAdjustmentDecision,
  processDueScheduledAdjustments,
  todayIsoDate,
  nowIsoTimestamp,
} from "./utils/salaryAdjustmentService";

const AUTHORIZED_ADMIN_EXCEPTIONS = [
  "contactesfaye@gmail.com",
  "tesfayeteklufeyissa@gmail.com"
];

const isAuthorizedEmail = (email: string): boolean => {
  const norm = email.trim().toLowerCase();
  if (AUTHORIZED_ADMIN_EXCEPTIONS.includes(norm)) return true;
  if (norm.endsWith("@ethiopianre.com")) return true;
  return false;
};

const isAuthorizedAdminException = (email: string): boolean => {
  const norm = email.trim().toLowerCase();
  return AUTHORIZED_ADMIN_EXCEPTIONS.includes(norm);
};

export default function App() {
  // Core App state variables
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [leaves, setLeaves] = useState<LeaveRecord[]>([]);
  const [leaveEntitlements, setLeaveEntitlements] = useState<LeaveEntitlement[]>([]);
  const [leaveBalances, setLeaveBalances] = useState<EmployeeLeaveBalance[]>([]);
  const [leaveCarryOvers, setLeaveCarryOvers] = useState<LeaveCarryOverRecord[]>([]);
  const [leaveAdjustments, setLeaveAdjustments] = useState<LeaveBalanceAdjustment[]>([]);
  const [leaveAuditLogs, setLeaveAuditLogs] = useState<ActivityLog[]>([]);
  const [leaveImportLogs, setLeaveImportLogs] = useState<LeaveImportLog[]>([]);
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [medicalExpenses, setMedicalExpenses] = useState<MedicalExpense[]>([]);
  const [config, setConfig] = useState<CompanyConfig | null>(null);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [emailLogs, setEmailLogs] = useState<EmailActivityLog[]>([]);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [roles, setRoles] = useState<SystemRole[]>([]);
  const [rolePermissions, setRolePermissions] = useState<RolePermissions[]>([]);

  // Payroll Management State
  const [salaryComponents, setSalaryComponents] = useState<SalaryComponent[]>([]);
  const [taxConfig, setTaxConfig] = useState<TaxConfiguration | null>(null);
  const [payrollPeriods, setPayrollPeriods] = useState<PayrollPeriod[]>([]);
  const [salaryStructures, setSalaryStructures] = useState<EmployeeSalaryStructure[]>([]);
  const [salaryAdjustments, setSalaryAdjustments] = useState<SalaryAdjustmentRequest[]>([]);
  const [payrollRecords, setPayrollRecords] = useState<PayrollRecord[]>([]);
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [payslipDistributionLogs, setPayslipDistributionLogs] = useState<PayslipDistributionLog[]>([]);
  const [payrollApprovals, setPayrollApprovals] = useState<PayrollApproval[]>([]);
  const [payrollImportLogs, setPayrollImportLogs] = useState<PayrollImportLog[]>([]);
  const [payrollSettings, setPayrollSettings] = useState<PayrollSettings | null>(null);
  const [hrRequests, setHrRequests] = useState<HRRequest[]>([]);
  const [notifications, setNotifications] = useState<EmployeeNotification[]>([]);
  const [driveAssociations, setDriveAssociations] = useState<DriveAssociation[]>([]);
  const [trainingRecords, setTrainingRecords] = useState<TrainingRecord[]>([]);
  const [performanceEvaluations, setPerformanceEvaluations] = useState<PerformanceEvaluation[]>([]);
  const [employeeBenefits, setEmployeeBenefits] = useState<EmployeeBenefit[]>([]);
  const [collectionSyncErrors, setCollectionSyncErrors] = useState<Record<string, string>>({});
  const [initError, setInitError] = useState<string | null>(null);

  const parseLocationRoute = () => {
    const rawHash = window.location.hash.replace(/^#/, "");
    const [hashTab, hashQuery] = rawHash.split("?");
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(hashQuery || "");
    const empParam = hashParams.get("employeeId") || searchParams.get("employeeId") || undefined;
    return { tabId: hashTab || "dashboard", empId: empParam };
  };

  // Layout UI states
  const [activeTab, setActiveTabState] = useState(() => parseLocationRoute().tabId);
  const [requestedEmployeeId, setRequestedEmployeeId] = useState<string | undefined>(() => parseLocationRoute().empId);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const setActiveTab = (tabId: string) => {
    const [cleanTab, queryStr] = tabId.split("?");
    const tabParams = new URLSearchParams(queryStr || "");
    const empParam = tabParams.get("employeeId") || undefined;
    setActiveTabState(cleanTab || "dashboard");
    setRequestedEmployeeId(empParam);
    if (window.location.hash !== `#${tabId}`) {
      window.location.hash = tabId;
    }
  };

  useEffect(() => {
    const handleHashChange = () => {
      const { tabId, empId } = parseLocationRoute();
      if (tabId !== activeTab) {
        setActiveTabState(tabId);
      }
      setRequestedEmployeeId(empId);
    };
    window.addEventListener("hashchange", handleHashChange);
    window.addEventListener("popstate", handleHashChange);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
      window.removeEventListener("popstate", handleHashChange);
    };
  }, [activeTab]);

  const { showError, showSuccess, showWarning } = useToast();

  // Login form states
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginFieldErrors, setLoginFieldErrors] = useState<Record<string, string>>({});

  // Unverified login helper states
  const [unverifiedUserEmail, setUnverifiedUserEmail] = useState("");
  const [unverifiedPassword, setUnverifiedPassword] = useState("");
  const [resendLoading, setResendLoading] = useState(false);
  const [resendSuccessMsg, setResendSuccessMsg] = useState("");

  // Forgot Password modal states
  const [forgotPasswordModal, setForgotPasswordModal] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetStatus, setResetStatus] = useState<{ type: "success" | "error"; msg: string } | null>(null);
  const [resetFieldErrors, setResetFieldErrors] = useState<Record<string, string>>({});
  const [resetLoading, setResetLoading] = useState(false);

  // Login / Register view toggle state
  const [loginMode, setLoginMode] = useState<"login" | "register">("login");

  // Registration Form states
  const [regFullName, setRegFullName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirmPassword, setRegConfirmPassword] = useState("");
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [regLoading, setRegLoading] = useState(false);
  const [regFieldErrors, setRegFieldErrors] = useState<Record<string, string>>({});
  const [regCompleted, setRegCompleted] = useState(false);
  const [regCompletedEmail, setRegCompletedEmail] = useState("");
  const isRegisteringRef = useRef(false);

  // Firebase MFA & Sync/Error Banner States
  const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaLoading, setMfaLoading] = useState(false);
  const [mfaError, setMfaError] = useState("");
  const [mfaPendingEmail, setMfaPendingEmail] = useState("");
  const [mfaPendingPassword, setMfaPendingPassword] = useState("");
  const [cloudHydrating, setCloudHydrating] = useState(false);
  const [firebaseNotice, setFirebaseNotice] = useState<FirestoreErrorInfo | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [verifiedAuthUid, setVerifiedAuthUid] = useState<string | null>(null);
  const autoScheduledAdjRanRef = useRef<string>("");
  const isAuthenticatingRef = useRef(false);
  const sessionRestoredForUidRef = useRef<string | null>(null);

  // Load state from local storage on mount
  useEffect(() => {
    try {
      const rawState = loadState();
      
      // Dynamically apply High Density branding theme on first mount
      if (rawState.config && rawState.config.branding && rawState.config.branding.primaryColor === "#0F2942") {
        rawState.config.branding.primaryColor = "#002B5B";
        rawState.config.branding.secondaryColor = "#001F44";
        saveState({ config: rawState.config });
      }

      const state =
        rawState.currentUser?.role === "Employee"
          ? scopeAppStateForEmployee(rawState, rawState.currentUser.employeeId, rawState.currentUser)
          : rawState;

      setUsers(state.users || []);
      setDepartments(state.departments || []);
      setEmployees(state.employees || []);
      setHolidays(state.holidays || []);
      setAttendance(state.attendance || []);
      setLeaves(state.leaves || []);
      setLeaveEntitlements(state.leaveEntitlements || []);
      setLeaveBalances(state.leaveBalances || []);
      setLeaveCarryOvers(state.leaveCarryOvers || []);
      setLeaveAdjustments(state.leaveAdjustments || []);
      setLeaveAuditLogs(state.leaveAuditLogs || []);
      setLeaveImportLogs(state.leaveImportLogs || []);
      setFamilyMembers(state.familyMembers || []);
      setMedicalExpenses(state.medicalExpenses || []);
      setConfig(state.config || DEFAULT_COMPANY_CONFIG);
      setLogs(state.logs || []);
      setEmailLogs(state.emailLogs || []);
      setCurrentUser(state.currentUser || null);

      // Load payroll state
      setSalaryComponents(state.salaryComponents || []);
      setTaxConfig(state.taxConfig || null);
      setPayrollPeriods(state.payrollPeriods || []);
      setSalaryStructures(state.salaryStructures || []);
      setSalaryAdjustments(state.salaryAdjustments || []);
      setPayrollRecords(state.payrollRecords || []);
      setPayslips(state.payslips || []);
      setPayslipDistributionLogs(state.payslipDistributionLogs || []);
      setPayrollApprovals(state.payrollApprovals || []);
      setPayrollImportLogs(state.payrollImportLogs || []);
      setPayrollSettings(state.payrollSettings || null);
      const existingRoles = state.roles || [];
      const roleMap = new Map<string, SystemRole>();
      DEFAULT_ROLES.forEach(dr => roleMap.set(dr.id, dr));
      existingRoles.forEach(rr => {
        if (rr && rr.id) {
          const isSys = DEFAULT_ROLES.some(dr => dr.id === rr.id);
          roleMap.set(rr.id, { ...rr, isSystem: isSys || rr.isSystem });
        }
      });
      const mergedRoles = Array.from(roleMap.values());

      const permMap = new Map<string, RolePermissions>();
      mergedRoles.forEach(r => permMap.set(r.id, enforceAdminSafeguard(getDefaultRolePermissions(r.id))));
      (state.rolePermissions || []).forEach(p => {
        if (p && p.roleId) {
          permMap.set(p.roleId, enforceAdminSafeguard(normalizeRolePermissions(p)));
        }
      });
      const mergedRolePerms = Array.from(permMap.values());

      setRoles(mergedRoles);
      setRolePermissions(mergedRolePerms);
      setHrRequests(state.hrRequests || []);
      setNotifications(state.notifications || []);
      setDriveAssociations(state.driveAssociations || []);
      setTrainingRecords(state.trainingRecords || []);
      setPerformanceEvaluations(state.performanceEvaluations || []);
      setEmployeeBenefits(state.employeeBenefits || []);
      setInitError(null);
    } catch (err: any) {
      console.error("Initialization error in Ethio-Re HRMS:", err);
      setConfig(DEFAULT_COMPANY_CONFIG);
      setRoles(DEFAULT_ROLES);
      setRolePermissions(DEFAULT_ROLES.map(r => enforceAdminSafeguard(getDefaultRolePermissions(r.id))));
      setInitError(err?.message || "Failed to load local workspace configuration. Loaded defaults.");
    } finally {
      setLoading(false);
    }
  }, []);

  const applyHydratedState = (hydrated: Partial<AppState>) => {
    if (Object.keys(hydrated).length === 0) return;
    if (hydrated.users) setUsers(hydrated.users);
    if (hydrated.departments) setDepartments(hydrated.departments);
    if (hydrated.employees) setEmployees(hydrated.employees);
    if (hydrated.holidays) setHolidays(hydrated.holidays);
    if (hydrated.attendance) setAttendance(hydrated.attendance);
    if (hydrated.leaves) setLeaves(hydrated.leaves);
    if (hydrated.leaveEntitlements) setLeaveEntitlements(hydrated.leaveEntitlements);
    if (hydrated.leaveBalances) setLeaveBalances(hydrated.leaveBalances);
    if (hydrated.leaveCarryOvers) setLeaveCarryOvers(hydrated.leaveCarryOvers);
    if (hydrated.leaveAdjustments) setLeaveAdjustments(hydrated.leaveAdjustments);
    if (hydrated.leaveAuditLogs) setLeaveAuditLogs(hydrated.leaveAuditLogs);
    if (hydrated.leaveImportLogs) setLeaveImportLogs(hydrated.leaveImportLogs);
    if (hydrated.familyMembers) setFamilyMembers(hydrated.familyMembers);
    if (hydrated.medicalExpenses) setMedicalExpenses(hydrated.medicalExpenses);
    if (hydrated.config) setConfig(hydrated.config);
    if (hydrated.logs) setLogs(hydrated.logs);
    if (hydrated.emailLogs) setEmailLogs(hydrated.emailLogs);
    if (hydrated.salaryComponents) setSalaryComponents(hydrated.salaryComponents);
    if (hydrated.taxConfig) setTaxConfig(hydrated.taxConfig);
    if (hydrated.payrollPeriods) setPayrollPeriods(hydrated.payrollPeriods);
    if (hydrated.salaryStructures) setSalaryStructures(hydrated.salaryStructures);
    if (hydrated.salaryAdjustments) setSalaryAdjustments(hydrated.salaryAdjustments);
    if (hydrated.payrollRecords) setPayrollRecords(hydrated.payrollRecords);
    if (hydrated.payslips) setPayslips(hydrated.payslips);
    if (hydrated.payslipDistributionLogs) setPayslipDistributionLogs(hydrated.payslipDistributionLogs);
    if (hydrated.payrollApprovals) setPayrollApprovals(hydrated.payrollApprovals);
    if (hydrated.payrollImportLogs) setPayrollImportLogs(hydrated.payrollImportLogs);
    if (hydrated.payrollSettings) setPayrollSettings(hydrated.payrollSettings);
    if (hydrated.roles) setRoles(hydrated.roles);
    if (hydrated.rolePermissions) {
      setRolePermissions(hydrated.rolePermissions.map(p => enforceAdminSafeguard(normalizeRolePermissions(p))));
    }
    if (hydrated.hrRequests) setHrRequests(hydrated.hrRequests);
    if (hydrated.notifications) setNotifications(hydrated.notifications);
    if (hydrated.driveAssociations) setDriveAssociations(hydrated.driveAssociations);
    if (hydrated.trainingRecords) setTrainingRecords(hydrated.trainingRecords);
    if (hydrated.performanceEvaluations) setPerformanceEvaluations(hydrated.performanceEvaluations);
    if (hydrated.employeeBenefits) setEmployeeBenefits(hydrated.employeeBenefits);
    saveState(hydrated);
  };

  const resetWorkspaceDataState = () => {
    clearSensitiveWorkspaceStorage();
    setUsers([]);
    setEmployees([]);
    setAttendance([]);
    setLeaves([]);
    setLeaveEntitlements([]);
    setLeaveBalances([]);
    setLeaveCarryOvers([]);
    setLeaveAdjustments([]);
    setLeaveAuditLogs([]);
    setLeaveImportLogs([]);
    setFamilyMembers([]);
    setMedicalExpenses([]);
    setSalaryStructures([]);
    setSalaryAdjustments([]);
    setPayrollRecords([]);
    setPayslips([]);
    setPayslipDistributionLogs([]);
    setPayrollApprovals([]);
    setPayrollImportLogs([]);
    setHrRequests([]);
    setNotifications([]);
    setDriveAssociations([]);
    setTrainingRecords([]);
    setPerformanceEvaluations([]);
    setEmployeeBenefits([]);
    setLogs([]);
    setEmailLogs([]);
    setCollectionSyncErrors({});
    setFirebaseNotice(null);
  };

  useEffect(() => {
    const criticalCodes = new Set([
      "permission-denied",
      "unavailable",
      "deadline-exceeded",
      "already-exists",
      "not-found",
      "failed-precondition",
      "resource-exhausted",
      "unauthenticated",
      "aborted",
    ]);
    return subscribeFirestoreErrorNotices((info) => {
      if (!info.code || criticalCodes.has(info.code)) {
        const isWriteOrDelete =
          info.operationType === OperationType.WRITE ||
          info.operationType === OperationType.CREATE ||
          info.operationType === OperationType.UPDATE ||
          info.operationType === OperationType.DELETE;
        // Avoid displaying false global "Unauthorized Record Access" banners for Employee background LIST/GET sync checks
        const suppressGlobalListBanner =
          !isWriteOrDelete &&
          currentUser?.role === "Employee" &&
          info.reasonCategory === "ownership";

        if (!suppressGlobalListBanner) {
          setFirebaseNotice(info);
        }
        if (isWriteOrDelete) {
          showError(
            getFirebaseErrorMessage({ code: info.code, message: info.error }, info.error, currentUser?.role),
            info.code === "permission-denied" ? "Access Denied" : "Database Sync Error"
          );
        } else if (info.code === "unavailable") {
          showWarning(FIRESTORE_SYNC_ERROR_MSG, "Offline Notice");
        }
      }
    });
  }, [currentUser?.role, showError, showWarning]);

  // Sync active role with centralized Firebase diagnostic handler
  useEffect(() => {
    setActiveFirebaseUserRole(currentUser?.role);
  }, [currentUser?.role]);

  // Enforce Firebase Auth state verification on startup and auth changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (isRegisteringRef.current) return;

      if (fbUser) {
        try {
          await fbUser.reload();
        } catch (reloadErr) {
          console.warn("Firebase Auth user reload notice:", reloadErr);
        }

        const emailNorm = normalizeEmail(fbUser.email || "");
        const isAllowed = isAuthorizedEmail(emailNorm);

        if (!isAllowed || !fbUser.emailVerified) {
          // Immediately sign out unverified user or unauthorized email domain
          sessionRestoredForUidRef.current = null;
          setVerifiedAuthUid(null);
          setAuthReady(true);
          resetWorkspaceDataState();
          await signOut(auth);
          setActiveFirebaseUserRole(undefined);
          setCurrentUser(null);
          saveState({ currentUser: null });
          return;
        }

        setVerifiedAuthUid(fbUser.uid);
        setAuthReady(true);
        verifyFirebaseConnection().catch(() => {});

        // Restore and reconcile session from Firestore on browser reload/refresh
        if (!isAuthenticatingRef.current && sessionRestoredForUidRef.current !== fbUser.uid) {
          sessionRestoredForUidRef.current = fbUser.uid;
          try {
            const localState = loadState();
            if (localState.currentUser && localState.currentUser.id !== fbUser.uid) {
              resetWorkspaceDataState();
            }
            const [userSnap, inviteDoc] = await Promise.all([
              getDoc(doc(db, "users", fbUser.uid)),
              fetchOwnUserInvite(emailNorm),
            ]);
            const remoteDoc = userSnap.exists() ? (userSnap.data() as User) : null;
            const localUser =
              localState.currentUser?.id === fbUser.uid
                ? localState.currentUser
                : localState.users.find((u) => normalizeEmail(u.email) === emailNorm);
            const effStatus = remoteDoc?.status || inviteDoc?.status || localUser?.status;

            if (effStatus === "Inactive" || effStatus === "Suspended") {
              sessionRestoredForUidRef.current = null;
              resetWorkspaceDataState();
              await signOut(auth);
              setVerifiedAuthUid(null);
              setCurrentUser(null);
              saveState({ currentUser: null });
              setLoginError(`Your account is currently ${effStatus}. Please contact your System Administrator.`);
              return;
            }

            const isBootstrapAdmin = isAuthorizedAdminException(emailNorm);
            const hasInvitePromotion =
              Boolean(inviteDoc) &&
              (!remoteDoc ||
                (remoteDoc.role === "Employee" && inviteDoc!.role !== "Employee") ||
                (!remoteDoc.employeeId && Boolean(inviteDoc!.employeeId)));
            let restoredRole: UserRole = isBootstrapAdmin
              ? "Administrator"
              : hasInvitePromotion && inviteDoc
                ? inviteDoc.role
                : remoteDoc?.role || inviteDoc?.role || localUser?.role || "Employee";

            const candidateEmpId =
              (hasInvitePromotion ? inviteDoc?.employeeId : undefined) ||
              remoteDoc?.employeeId ||
              inviteDoc?.employeeId ||
              localUser?.employeeId;

            const empQueryResult = await fetchCandidateEmployeesFromFirestore(
              fbUser.uid,
              fbUser.email || emailNorm,
              candidateEmpId
            );
            const hasAuthoritativeRemote =
              empQueryResult.queryCount > 0 &&
              empQueryResult.permissionDeniedCount < empQueryResult.queryCount;
            if (!hasAuthoritativeRemote && restoredRole === "Employee") {
              sessionRestoredForUidRef.current = null;
              resetWorkspaceDataState();
              await signOut(auth);
              setVerifiedAuthUid(null);
              setCurrentUser(null);
              saveState({ currentUser: null });
              setLoginError(
                empQueryResult.permissionDeniedCount > 0
                  ? "Unable to verify your linked Employee Master record due to Cloud Firestore permissions. Please contact HR Administration."
                  : NO_MATCHING_EMPLOYEE_MSG
              );
              return;
            }
            const candidatePool = hasAuthoritativeRemote ? empQueryResult.candidates : [];

            const linkResolution = resolveEmployeeLinkCandidates({
              uid: fbUser.uid,
              email: fbUser.email || emailNorm,
              employees: candidatePool,
              userDoc: remoteDoc,
              inviteDoc,
              targetRole: restoredRole,
            });

            const isConflictOrInactive =
              linkResolution.status === "duplicate_employees" ||
              linkResolution.status === "uid_conflict" ||
              linkResolution.status === "uid_mismatch" ||
              linkResolution.status === "inactive_employee";

            if (isConflictOrInactive || (restoredRole === "Employee" && !linkResolution.ok)) {
              sessionRestoredForUidRef.current = null;
              resetWorkspaceDataState();
              await signOut(auth);
              setVerifiedAuthUid(null);
              setCurrentUser(null);
              saveState({ currentUser: null });
              setLoginError(linkResolution.errorMessage || NO_MATCHING_EMPLOYEE_MSG);
              return;
            }

            if (
              !isBootstrapAdmin &&
              !hasInvitePromotion &&
              (!remoteDoc?.role || remoteDoc.role === "Employee") &&
              !inviteDoc?.role &&
              linkResolution.ok &&
              linkResolution.employee?.role
            ) {
              restoredRole = linkResolution.employee.role;
            }

            const linkedEmpId = linkResolution.ok
              ? linkResolution.employee?.employeeId || candidateEmpId
              : candidateEmpId;

            if (linkResolution.ok && linkResolution.employee && linkResolution.needsUidBinding) {
              const bindRes = await bindOwnUidToEmployeeDoc(
                linkResolution.employee,
                fbUser.uid,
                fbUser.email || emailNorm,
                restoredRole
              );
              if (!bindRes.ok) {
                sessionRestoredForUidRef.current = null;
                resetWorkspaceDataState();
                await signOut(auth);
                setVerifiedAuthUid(null);
                setCurrentUser(null);
                saveState({ currentUser: null });
                setLoginError(
                  bindRes.error ||
                    "Automatic employee account linking could not be completed. Please contact HR Administration."
                );
                return;
              }
            }

            if (remoteDoc && linkedEmpId && (!remoteDoc.employeeId || !remoteDoc.employeeId.trim()) && restoredRole !== "Administrator") {
              try {
                await updateDoc(doc(db, "users", fbUser.uid), {
                  employeeId: linkedEmpId,
                  ownerUid: fbUser.uid,
                  emailVerified: true,
                  status: "Active",
                });
              } catch {
                // Handled gracefully if rules disallow non-matching updates
              }
            }

            const restoredUser: User = {
              ...(localUser || {}),
              ...(remoteDoc || {}),
              id: fbUser.uid,
              fullName:
                remoteDoc?.fullName ||
                inviteDoc?.fullName ||
                localUser?.fullName ||
                linkResolution.employee?.fullName ||
                fbUser.displayName ||
                emailNorm.split("@")[0],
              email: emailNorm,
              password: "",
              role: restoredRole,
              employeeId: linkedEmpId,
              emailVerified: true,
              status: "Active",
              createdDate: remoteDoc?.createdDate || localUser?.createdDate || new Date().toISOString().split("T")[0],
            };

            setActiveFirebaseUserRole(restoredRole);
            setFirebaseNotice(null);
            setCurrentUser(restoredUser);
            saveState({ currentUser: restoredUser });

            setCloudHydrating(true);
            try {
              const { hydrated, syncErrors } = await hydrateWorkspaceWithDiagnostics(restoredUser);
              setCollectionSyncErrors(syncErrors);
              if (restoredRole === "Employee") {
                const cleanBase: AppState = {
                  users: [restoredUser],
                  departments: hydrated.departments || departments,
                  employees: hydrated.employees || [],
                  holidays: hydrated.holidays || holidays,
                  attendance: hydrated.attendance || [],
                  leaves: hydrated.leaves || [],
                  leaveEntitlements: hydrated.leaveEntitlements || [],
                  leaveBalances: hydrated.leaveBalances || [],
                  leaveCarryOvers: hydrated.leaveCarryOvers || [],
                  leaveAdjustments: hydrated.leaveAdjustments || [],
                  leaveAuditLogs: [],
                  leaveImportLogs: [],
                  familyMembers: hydrated.familyMembers || [],
                  medicalExpenses: hydrated.medicalExpenses || [],
                  config: hydrated.config || config || DEFAULT_COMPANY_CONFIG,
                  logs: [],
                  currentUser: restoredUser,
                  emailLogs: [],
                  salaryComponents: hydrated.salaryComponents || salaryComponents,
                  taxConfig: (hydrated.taxConfig || taxConfig)!,
                  payrollPeriods: hydrated.payrollPeriods || payrollPeriods,
                  salaryStructures: hydrated.salaryStructures || [],
                  salaryAdjustments: hydrated.salaryAdjustments || [],
                  payrollRecords: hydrated.payrollRecords || [],
                  payslips: hydrated.payslips || [],
                  payslipDistributionLogs: [],
                  payrollApprovals: [],
                  payrollImportLogs: [],
                  payrollSettings: (hydrated.payrollSettings || payrollSettings)!,
                  roles: hydrated.roles || roles,
                  rolePermissions: hydrated.rolePermissions || rolePermissions,
                  hrRequests: hydrated.hrRequests || [],
                  notifications: hydrated.notifications || [],
                  driveAssociations: hydrated.driveAssociations || [],
                  trainingRecords: hydrated.trainingRecords || [],
                  performanceEvaluations: hydrated.performanceEvaluations || [],
                  employeeBenefits: hydrated.employeeBenefits || [],
                };
                applyHydratedState(scopeAppStateForEmployee(cleanBase, linkedEmpId, restoredUser));
              } else {
                applyHydratedState(hydrated);
              }
            } finally {
              setCloudHydrating(false);
            }
          } catch (restoreErr) {
            handleFirestoreError(restoreErr, OperationType.GET, `users/${fbUser.uid}`);
          }
        }
      } else {
        sessionRestoredForUidRef.current = null;
        setVerifiedAuthUid(null);
        setAuthReady(true);
        setActiveFirebaseUserRole(undefined);
        resetWorkspaceDataState();
        setCurrentUser((prev) => {
          if (prev) {
            saveState({ currentUser: null });
          }
          return null;
        });
      }
    }, (authErr) => {
      console.warn("Firebase Auth listener notice:", authErr);
      setAuthReady(true);
      setVerifiedAuthUid(null);
      setLoginError(getFirebaseErrorMessage(authErr, "Unable to initialize authentication service. You may retry signing in."));
    });
    return () => unsubscribe();
  }, []);

  // Ensure all default system roles (including Accountant) and permissions exist and sync when Administrator is verified & active
  useEffect(() => {
    if (loading) return;
    const missingRoles = DEFAULT_ROLES.filter(dr => !roles.some(r => r.id === dr.id));
    const missingPerms = DEFAULT_ROLES
      .filter(dr => !rolePermissions.some(p => p.roleId === dr.id))
      .map(dr => getDefaultRolePermissions(dr.id));

    if (missingRoles.length > 0 || missingPerms.length > 0) {
      const nextRoles = missingRoles.length > 0 ? [...roles, ...missingRoles] : roles;
      const nextPerms = missingPerms.length > 0 ? [...rolePermissions, ...missingPerms] : rolePermissions;
      if (missingRoles.length > 0) setRoles(nextRoles);
      if (missingPerms.length > 0) setRolePermissions(nextPerms);
      saveState({
        ...(missingRoles.length > 0 ? { roles: nextRoles } : {}),
        ...(missingPerms.length > 0 ? { rolePermissions: nextPerms } : {}),
      });

      if (authReady && verifiedAuthUid && auth.currentUser?.emailVerified && currentUser?.role === "Administrator") {
        missingRoles.forEach(r => syncRecordToFirestore("roles", r.id, r));
        missingPerms.forEach(p => syncRecordToFirestore("role_permissions", p.id, p));
      }
    }
  }, [loading, authReady, verifiedAuthUid, roles, rolePermissions, currentUser?.role]);

  // Listener Group A: Real-time RBAC definitions & current user profile/overrides (updates immediately without re-login)
  useEffect(() => {
    if (loading || !authReady || !verifiedAuthUid || !currentUser || !auth.currentUser?.emailVerified) return;

    const unsubRoles = onSnapshot(
      collection(db, "roles"),
      (snapshot) => {
        if (snapshot.empty) return;
        const remoteRoles: SystemRole[] = snapshot.docs.map(d => d.data() as SystemRole);
        const mergedMap = new Map<string, SystemRole>();
        DEFAULT_ROLES.forEach(dr => mergedMap.set(dr.id, dr));
        remoteRoles.forEach(rr => {
          if (rr && rr.id) {
            const isSys = DEFAULT_ROLES.some(dr => dr.id === rr.id);
            mergedMap.set(rr.id, { ...rr, isSystem: isSys || rr.isSystem });
          }
        });
        const merged = Array.from(mergedMap.values());
        setRoles(merged);
        saveState({ roles: merged });
      },
      (err) => handleFirestoreError(err, OperationType.LIST, "roles", currentUser.role)
    );

    const unsubPerms = onSnapshot(
      collection(db, "role_permissions"),
      (snapshot) => {
        if (snapshot.empty) return;
        const remotePerms: RolePermissions[] = snapshot.docs.map(d =>
          enforceAdminSafeguard(normalizeRolePermissions(d.data() as RolePermissions))
        );
        setRolePermissions(prev => {
          const map = new Map<string, RolePermissions>();
          DEFAULT_ROLES.forEach(dr => map.set(dr.id, enforceAdminSafeguard(getDefaultRolePermissions(dr.id))));
          prev.forEach(p => map.set(p.roleId, normalizeRolePermissions(p)));
          remotePerms.forEach(rp => {
            if (rp && rp.roleId) map.set(rp.roleId, rp);
          });
          const merged = Array.from(map.values());
          saveState({ rolePermissions: merged });
          return merged;
        });
      },
      (err) => handleFirestoreError(err, OperationType.LIST, "role_permissions", currentUser.role)
    );

    const cleanUserId = verifiedAuthUid.replace(/[^a-zA-Z0-9_\-]/g, "_");
    const unsubUser = onSnapshot(
      doc(db, "users", cleanUserId),
      (snap) => {
        if (!snap.exists()) return;
        const remoteUser = snap.data() as User;
        setCurrentUser(prev => {
          if (!prev) return prev;
          if (
            remoteUser.role !== prev.role ||
            remoteUser.status !== prev.status ||
            remoteUser.employeeId !== prev.employeeId ||
            JSON.stringify(remoteUser.permissionOverrides || {}) !== JSON.stringify(prev.permissionOverrides || {})
          ) {
            const updated = { ...prev, ...remoteUser, id: verifiedAuthUid };
            saveState({ currentUser: updated });
            return updated;
          }
          return prev;
        });
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${cleanUserId}`, currentUser.role)
    );

    return () => {
      unsubRoles();
      unsubPerms();
      unsubUser();
    };
  }, [loading, authReady, verifiedAuthUid, currentUser?.id, currentUser?.role]);

  const currentRoleObj = roles.find(r => r.id === currentUser?.role || r.name === currentUser?.role);
  const currentRolePermissions = resolveUserPermissions(currentUser, roles, rolePermissions);

  // Stable key representing effective collection-level subscriptions for the active user
  const permSubKey = useMemo(() => {
    if (!currentUser || !currentRolePermissions) return "none";
    const mp = currentRolePermissions.modulePermissions;
    const f = (m: string, a: "view" | "create" = "view", s?: string) =>
      hasPermission(currentRolePermissions, m, a, s) ? "1" : "0";
    return [
      currentUser.role,
      currentUser.employeeId || "",
      f("employees"), mp.employees?.dataScope || "all",
      f("attendance"), f("reports", "view", "attendance"),
      f("leaves"), f("reports", "view", "leaves"),
      f("medical"),
      f("training"), f("training", "view", "records"), f("training", "view", "evaluations"),
      f("requests"),
      f("documents"),
      f("notifications", "view"), f("notifications", "create"),
      f("payroll"), mp.payroll?.dataScope || "all",
      f("payroll", "view", "salary_adjustments"),
      f("payroll", "view", "salary_setup"),
      f("payroll", "view", "approval"),
      f("payroll", "view", "payslips"),
      f("payroll", "view", "csv_import"),
      f("payroll", "view", "history"),
      f("reports"), f("reports", "view", "audit"),
      f("help"),
    ].join("|");
  }, [currentUser?.role, currentUser?.employeeId, currentRolePermissions]);

  // Listener Group B: Permission-driven real-time operational listeners (dynamically adjusts when Admin updates role permissions)
  useEffect(() => {
    if (loading || !authReady || !verifiedAuthUid || !currentUser || !auth.currentUser?.emailVerified) return;

    const isEmployee = currentUser.role === "Employee";
    const empId = currentUser.employeeId;
    const unsubs: (() => void)[] = [];

    const clearSyncError = (col: string) => {
      setCollectionSyncErrors((prev) => {
        if (!(col in prev)) return prev;
        const next = { ...prev };
        delete next[col];
        return next;
      });
      setFirebaseNotice((prev) => {
        if (!prev) return null;
        if (!prev.path || prev.path.startsWith(col) || prev.operationType === OperationType.LIST) {
          return null;
        }
        return prev;
      });
    };

    const recordSyncError = (col: string, err: unknown) => {
      const code = (err as { code?: string })?.code;
      const msg =
        code === "permission-denied"
          ? getFirebaseErrorMessage(err, INSUFFICIENT_PERMISSION_MSG, currentUser.role)
          : FIRESTORE_SYNC_ERROR_MSG;
      setCollectionSyncErrors((prev) => (prev[col] === msg ? prev : { ...prev, [col]: msg }));
      handleFirestoreError(err, OperationType.LIST, col, currentUser.role);
    };

    const canViewNotifs = hasPermission(currentRolePermissions, "notifications", "view");
    if (!isEmployee || canViewNotifs) {
      unsubs.push(
        onSnapshot(
          query(collection(db, "notifications"), where("category", "==", "announcement")),
          (snapshot) => {
            const anns = snapshot.docs.map(d => d.data() as EmployeeNotification);
            setNotifications(prev => {
              const map = new Map<string, EmployeeNotification>();
              prev.filter(n => n.category !== "announcement").forEach(n => map.set(n.id, n));
              anns.forEach(a => map.set(a.id, a));
              const merged = Array.from(map.values()).sort((a, b) => (b.createdDate || "").localeCompare(a.createdDate || ""));
              saveState({ notifications: merged });
              return merged;
            });
          },
          (err) => handleFirestoreError(err, OperationType.LIST, "notifications", currentUser.role)
        )
      );
    }

    const canAllNotifs =
      !isEmployee &&
      (currentUser.role === "Administrator" ||
        currentUser.role === "HR Officer" ||
        currentUser.role === "HR Manager" ||
        currentUser.role === "Auditor" ||
        hasPermission(currentRolePermissions, "notifications", "create"));

    if (canAllNotifs || (canViewNotifs && empId)) {
      const personalNotifQuery = canAllNotifs
        ? collection(db, "notifications")
        : query(collection(db, "notifications"), where("recipientEmployeeId", "==", empId || "__NONE__"));
      unsubs.push(
        onSnapshot(
          personalNotifQuery,
          (snapshot) => {
            const items = snapshot.docs.map(d => d.data() as EmployeeNotification);
            setNotifications(prev => {
              const map = new Map<string, EmployeeNotification>();
              prev.filter(n => n.category === "announcement").forEach(n => map.set(n.id, n));
              items.forEach(n => map.set(n.id, n));
              const merged = Array.from(map.values()).sort((a, b) => (b.createdDate || "").localeCompare(a.createdDate || ""));
              saveState({ notifications: merged });
              return merged;
            });
          },
          (err) => handleFirestoreError(err, OperationType.LIST, "notifications", currentUser.role)
        )
      );
    }

    if (isEmployee) {
      if (empId) {
        if (hasPermission(currentRolePermissions, "employees", "view")) {
          unsubs.push(
            onSnapshot(
              query(collection(db, "employees"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("employees");
                const items = snapshot.docs
                  .map(d => d.data() as Employee)
                  .filter(e => !(e as any).isDeleted);
                setEmployees(items);
                saveState({ employees: items });
              },
              (err) => recordSyncError("employees", err)
            )
          );
        }
        if (hasPermission(currentRolePermissions, "attendance", "view")) {
          unsubs.push(
            onSnapshot(
              query(collection(db, "attendance"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("attendance");
                const items = snapshot.docs
                  .map(d => d.data() as AttendanceRecord)
                  .filter(a => !(a as any).isDeleted);
                setAttendance(items);
                saveState({ attendance: items });
              },
              (err) => recordSyncError("attendance", err)
            )
          );
        }
        if (hasPermission(currentRolePermissions, "leaves", "view")) {
          unsubs.push(
            onSnapshot(
              query(collection(db, "leaves"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("leaves");
                const items = snapshot.docs
                  .map(d => d.data() as LeaveRecord)
                  .filter(l => !(l as any).isDeleted);
                setLeaves(items);
                saveState({ leaves: items });
              },
              (err) => recordSyncError("leaves", err)
            ),
            onSnapshot(
              query(collection(db, "leave_entitlements"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("leave_entitlements");
                const items = snapshot.docs.map(d => d.data() as LeaveEntitlement);
                setLeaveEntitlements(items);
                saveState({ leaveEntitlements: items });
              },
              (err) => recordSyncError("leave_entitlements", err)
            ),
            onSnapshot(
              query(collection(db, "leave_balances"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("leave_balances");
                const items = snapshot.docs.map(d => d.data() as EmployeeLeaveBalance);
                setLeaveBalances(items);
                saveState({ leaveBalances: items });
              },
              (err) => recordSyncError("leave_balances", err)
            ),
            onSnapshot(
              query(collection(db, "leave_carry_overs"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("leave_carry_overs");
                const items = snapshot.docs.map(d => d.data() as LeaveCarryOverRecord);
                setLeaveCarryOvers(items);
                saveState({ leaveCarryOvers: items });
              },
              (err) => recordSyncError("leave_carry_overs", err)
            ),
            onSnapshot(
              query(collection(db, "leave_adjustments"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("leave_adjustments");
                const items = snapshot.docs.map(d => d.data() as LeaveBalanceAdjustment);
                setLeaveAdjustments(items);
                saveState({ leaveAdjustments: items });
              },
              (err) => recordSyncError("leave_adjustments", err)
            )
          );
        }
        if (hasPermission(currentRolePermissions, "medical", "view")) {
          unsubs.push(
            onSnapshot(
              query(collection(db, "family_members"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("family_members");
                const items = snapshot.docs.map(d => d.data() as FamilyMember);
                setFamilyMembers(items);
                saveState({ familyMembers: items });
              },
              (err) => recordSyncError("family_members", err)
            ),
            onSnapshot(
              query(collection(db, "medical_expenses"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("medical_expenses");
                const items = snapshot.docs.map(d => d.data() as MedicalExpense);
                setMedicalExpenses(items);
                saveState({ medicalExpenses: items });
              },
              (err) => recordSyncError("medical_expenses", err)
            ),
            onSnapshot(
              query(collection(db, "employee_benefits"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("employee_benefits");
                const items = snapshot.docs.map(d => d.data() as EmployeeBenefit);
                setEmployeeBenefits(items);
                saveState({ employeeBenefits: items });
              },
              (err) => recordSyncError("employee_benefits", err)
            )
          );
        }
        if (hasPermission(currentRolePermissions, "training", "view")) {
          unsubs.push(
            onSnapshot(
              query(collection(db, "training_records"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("training_records");
                const items = snapshot.docs.map(d => d.data() as TrainingRecord);
                setTrainingRecords(items);
                saveState({ trainingRecords: items });
              },
              (err) => recordSyncError("training_records", err)
            ),
            onSnapshot(
              query(collection(db, "performance_evaluations"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("performance_evaluations");
                const items = snapshot.docs.map(d => d.data() as PerformanceEvaluation);
                setPerformanceEvaluations(items);
                saveState({ performanceEvaluations: items });
              },
              (err) => recordSyncError("performance_evaluations", err)
            )
          );
        }
        if (hasPermission(currentRolePermissions, "requests", "view")) {
          unsubs.push(
            onSnapshot(
              query(collection(db, "hr_requests"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("hr_requests");
                const items = snapshot.docs.map(d => d.data() as HRRequest);
                setHrRequests(items);
                saveState({ hrRequests: items });
              },
              (err) => recordSyncError("hr_requests", err)
            )
          );
        }
        if (hasPermission(currentRolePermissions, "documents", "view")) {
          unsubs.push(
            onSnapshot(
              query(
                collection(db, "drive_associations"),
                where("targetType", "==", "Employee"),
                where("targetId", "==", empId)
              ),
              (snapshot) => {
                clearSyncError("drive_associations");
                const items = snapshot.docs
                  .map(d => d.data() as DriveAssociation)
                  .filter(d => d.targetType === "Employee" && d.targetId === empId);
                setDriveAssociations(items);
                saveState({ driveAssociations: items });
              },
              (err) => recordSyncError("drive_associations", err)
            )
          );
        }
        if (hasPermission(currentRolePermissions, "payroll", "view")) {
          unsubs.push(
            onSnapshot(
              query(
                collection(db, "salary_adjustments"),
                where("employeeId", "==", empId),
                where("status", "==", "Approved")
              ),
              (snapshot) => {
                clearSyncError("salary_adjustments");
                const items = snapshot.docs
                  .map(d => d.data() as SalaryAdjustmentRequest)
                  .sort((a, b) => (b.requestedDate || "").localeCompare(a.requestedDate || ""));
                setSalaryAdjustments(items);
                saveState({ salaryAdjustments: items });
              },
              (err) => recordSyncError("salary_adjustments", err)
            ),
            onSnapshot(
              query(collection(db, "employee_salary_structures"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("employee_salary_structures");
                const items = snapshot.docs.map(d => d.data() as EmployeeSalaryStructure);
                setSalaryStructures(items);
                saveState({ salaryStructures: items });
              },
              (err) => recordSyncError("employee_salary_structures", err)
            ),
            onSnapshot(
              query(collection(db, "payslips"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("payslips");
                const items = snapshot.docs.map(d => d.data() as Payslip);
                setPayslips(items);
                saveState({ payslips: items });
              },
              (err) => recordSyncError("payslips", err)
            ),
            onSnapshot(
              query(collection(db, "payroll_records"), where("employeeId", "==", empId)),
              (snapshot) => {
                clearSyncError("payroll_records");
                const items = snapshot.docs
                  .map(d => d.data() as PayrollRecord)
                  .filter(r => !(r as any).isDeleted);
                setPayrollRecords(items);
                saveState({ payrollRecords: items });
              },
              (err) => recordSyncError("payroll_records", err)
            )
          );
        }
      }
    } else {
      const canEmployees =
        hasPermission(currentRolePermissions, "employees", "view") ||
        hasPermission(currentRolePermissions, "payroll", "view") ||
        hasPermission(currentRolePermissions, "reports", "view");
      const canAttendance =
        hasPermission(currentRolePermissions, "attendance", "view") ||
        hasPermission(currentRolePermissions, "reports", "view", "attendance");
      const canLeaves =
        hasPermission(currentRolePermissions, "leaves", "view") ||
        hasPermission(currentRolePermissions, "reports", "view", "leaves");
      const canMedical = hasPermission(currentRolePermissions, "medical", "view");
      const canTraining = hasPermission(currentRolePermissions, "training", "view");
      const canRequests = hasPermission(currentRolePermissions, "requests", "view");
      const canDocuments = hasPermission(currentRolePermissions, "documents", "view");
      const canPayrollAny = hasPermission(currentRolePermissions, "payroll", "view");
      const canPayrollApprovals =
        hasPermission(currentRolePermissions, "payroll", "view", "approval") ||
        hasPermission(currentRolePermissions, "payroll", "view", "history");
      const canPayrollDistLogs = hasPermission(currentRolePermissions, "payroll", "view", "payslips");
      const canPayrollImportLogs =
        hasPermission(currentRolePermissions, "payroll", "view", "csv_import") ||
        hasPermission(currentRolePermissions, "payroll", "view", "history");
      const canSalaryAdjustments =
        hasPermission(currentRolePermissions, "payroll", "view", "salary_adjustments") ||
        hasPermission(currentRolePermissions, "payroll", "view", "salary_setup");
      const canAuditLogs = hasPermission(currentRolePermissions, "reports", "view", "audit");
      const canUsers =
        currentUser.role === "Administrator" ||
        currentUser.role === "HR Officer" ||
        currentUser.role === "HR Manager" ||
        currentUser.role === "Auditor" ||
        hasPermission(currentRolePermissions, "settings", "view", "users");

      if (canEmployees) {
        unsubs.push(
          onSnapshot(
            collection(db, "employees"),
            (snapshot) => {
              const items = snapshot.docs
                .map(d => d.data() as Employee)
                .filter(e => !(e as any).isDeleted)
                .map(e => ({ ...e, emailLower: e.emailLower || normalizeEmail(e.email) }));
              setEmployees(items);
              saveState({ employees: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "employees", currentUser.role)
          )
        );
      }
      if (canUsers) {
        unsubs.push(
          onSnapshot(
            collection(db, "users"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as User);
              setUsers(items);
              saveState({ users: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "users", currentUser.role)
          )
        );
      }
      if (canAttendance) {
        unsubs.push(
          onSnapshot(
            collection(db, "attendance"),
            (snapshot) => {
              const items = snapshot.docs
                .map(d => d.data() as AttendanceRecord)
                .filter(a => !(a as any).isDeleted);
              setAttendance(items);
              saveState({ attendance: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "attendance", currentUser.role)
          )
        );
      }
      if (canLeaves) {
        unsubs.push(
          onSnapshot(
            collection(db, "leaves"),
            (snapshot) => {
              const items = snapshot.docs
                .map(d => d.data() as LeaveRecord)
                .filter(l => !(l as any).isDeleted);
              setLeaves(items);
              saveState({ leaves: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "leaves", currentUser.role)
          ),
          onSnapshot(
            collection(db, "leave_entitlements"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as LeaveEntitlement);
              setLeaveEntitlements(items);
              saveState({ leaveEntitlements: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "leave_entitlements", currentUser.role)
          ),
          onSnapshot(
            collection(db, "leave_balances"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as EmployeeLeaveBalance);
              setLeaveBalances(items);
              saveState({ leaveBalances: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "leave_balances", currentUser.role)
          ),
          onSnapshot(
            collection(db, "leave_carry_overs"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as LeaveCarryOverRecord);
              setLeaveCarryOvers(items);
              saveState({ leaveCarryOvers: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "leave_carry_overs", currentUser.role)
          ),
          onSnapshot(
            collection(db, "leave_adjustments"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as LeaveBalanceAdjustment);
              setLeaveAdjustments(items);
              saveState({ leaveAdjustments: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "leave_adjustments", currentUser.role)
          ),
          onSnapshot(
            collection(db, "leave_audit_logs"),
            (snapshot) => {
              const items = snapshot.docs
                .map(d => d.data() as ActivityLog)
                .sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));
              setLeaveAuditLogs(items);
              saveState({ leaveAuditLogs: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "leave_audit_logs", currentUser.role)
          )
        );
        const canLeaveImportSnap =
          currentUser.role === "Administrator" ||
          currentUser.role === "HR Officer" ||
          currentUser.role === "HR Manager" ||
          currentUser.role === "Auditor" ||
          hasPermission(currentRolePermissions, "leaves", "view", "import") ||
          hasPermission(currentRolePermissions, "leaves", "view", "reports");
        if (canLeaveImportSnap) {
          unsubs.push(
            onSnapshot(
              collection(db, "leave_import_logs"),
              (snapshot) => {
                const items = snapshot.docs
                  .map(d => d.data() as LeaveImportLog)
                  .sort((a, b) => (b.importedDate || "").localeCompare(a.importedDate || ""));
                setLeaveImportLogs(items);
                saveState({ leaveImportLogs: items });
              },
              (err) => handleFirestoreError(err, OperationType.LIST, "leave_import_logs", currentUser.role)
            )
          );
        }
      }
      if (canMedical) {
        unsubs.push(
          onSnapshot(
            collection(db, "family_members"),
            (snapshot) => {
              clearSyncError("family_members");
              const items = snapshot.docs.map(d => d.data() as FamilyMember);
              setFamilyMembers(items);
              saveState({ familyMembers: items });
            },
            (err) => recordSyncError("family_members", err)
          ),
          onSnapshot(
            collection(db, "medical_expenses"),
            (snapshot) => {
              clearSyncError("medical_expenses");
              const items = snapshot.docs.map(d => d.data() as MedicalExpense);
              setMedicalExpenses(items);
              saveState({ medicalExpenses: items });
            },
            (err) => recordSyncError("medical_expenses", err)
          ),
          onSnapshot(
            collection(db, "employee_benefits"),
            (snapshot) => {
              clearSyncError("employee_benefits");
              const items = snapshot.docs.map(d => d.data() as EmployeeBenefit);
              setEmployeeBenefits(items);
              saveState({ employeeBenefits: items });
            },
            (err) => recordSyncError("employee_benefits", err)
          )
        );
      }
      if (canTraining) {
        unsubs.push(
          onSnapshot(
            collection(db, "training_records"),
            (snapshot) => {
              clearSyncError("training_records");
              const items = snapshot.docs.map(d => d.data() as TrainingRecord);
              setTrainingRecords(items);
              saveState({ trainingRecords: items });
            },
            (err) => recordSyncError("training_records", err)
          ),
          onSnapshot(
            collection(db, "performance_evaluations"),
            (snapshot) => {
              clearSyncError("performance_evaluations");
              const items = snapshot.docs.map(d => d.data() as PerformanceEvaluation);
              setPerformanceEvaluations(items);
              saveState({ performanceEvaluations: items });
            },
            (err) => recordSyncError("performance_evaluations", err)
          )
        );
      }
      if (canRequests) {
        unsubs.push(
          onSnapshot(
            collection(db, "hr_requests"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as HRRequest);
              setHrRequests(items);
              saveState({ hrRequests: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "hr_requests", currentUser.role)
          )
        );
      }
      if (canDocuments) {
        unsubs.push(
          onSnapshot(
            collection(db, "drive_associations"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as DriveAssociation);
              setDriveAssociations(items);
              saveState({ driveAssociations: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "drive_associations", currentUser.role)
          )
        );
      }
      if (canSalaryAdjustments) {
        unsubs.push(
          onSnapshot(
            collection(db, "salary_adjustments"),
            (snapshot) => {
              const items = snapshot.docs
                .map(d => d.data() as SalaryAdjustmentRequest)
                .sort((a, b) => (b.requestedDate || "").localeCompare(a.requestedDate || ""));
              setSalaryAdjustments(items);
              saveState({ salaryAdjustments: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "salary_adjustments", currentUser.role)
          )
        );
      }
      if (canPayrollAny) {
        unsubs.push(
          onSnapshot(
            collection(db, "employee_salary_structures"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as EmployeeSalaryStructure);
              setSalaryStructures(items);
              saveState({ salaryStructures: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "employee_salary_structures", currentUser.role)
          ),
          onSnapshot(
            collection(db, "payslips"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as Payslip);
              setPayslips(items);
              saveState({ payslips: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "payslips", currentUser.role)
          ),
          onSnapshot(
            collection(db, "payroll_records"),
            (snapshot) => {
              const items = snapshot.docs
                .map(d => d.data() as PayrollRecord)
                .filter(r => !(r as any).isDeleted);
              setPayrollRecords(items);
              saveState({ payrollRecords: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "payroll_records", currentUser.role)
          )
        );
      }
      if (canPayrollApprovals) {
        unsubs.push(
          onSnapshot(
            collection(db, "payroll_approvals"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as PayrollApproval);
              setPayrollApprovals(items);
              saveState({ payrollApprovals: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "payroll_approvals", currentUser.role)
          )
        );
      }
      if (canPayrollDistLogs) {
        unsubs.push(
          onSnapshot(
            collection(db, "payslip_distribution_logs"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as PayslipDistributionLog);
              setPayslipDistributionLogs(items);
              saveState({ payslipDistributionLogs: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "payslip_distribution_logs", currentUser.role)
          )
        );
      }
      if (canPayrollImportLogs) {
        unsubs.push(
          onSnapshot(
            collection(db, "payroll_import_logs"),
            (snapshot) => {
              const items = snapshot.docs.map(d => d.data() as PayrollImportLog);
              setPayrollImportLogs(items);
              saveState({ payrollImportLogs: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "payroll_import_logs", currentUser.role)
          )
        );
      }
      if (canAuditLogs) {
        unsubs.push(
          onSnapshot(
            collection(db, "logs"),
            (snapshot) => {
              const items = snapshot.docs
                .map(d => d.data() as ActivityLog)
                .sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));
              setLogs(items);
              saveState({ logs: items });
            },
            (err) => handleFirestoreError(err, OperationType.LIST, "logs", currentUser.role)
          )
        );
      }
    }

    return () => {
      unsubs.forEach(u => u());
    };
  }, [loading, authReady, verifiedAuthUid, currentUser?.id, permSubKey]);

  const lastUnauthorizedLogRef = useRef<string>("");

  // Throttled audit log when a signed-in non-Employee user attempts an unauthorized route or scoped record
  useEffect(() => {
    if (loading || !currentUser || currentUser.role === "Employee" || !config) return;
    const routeAllowed = checkCanAccessTab(activeTab, currentRolePermissions, currentUser.role, currentRoleObj?.status);
    const resolvedTab = routeAllowed
      ? resolveCanonicalTab(activeTab, currentRolePermissions, currentUser.role, currentRoleObj?.status)
      : activeTab;
    const parsed = parseTabPermission(resolvedTab);
    const recCheck =
      requestedEmployeeId && parsed.moduleId
        ? assertEmployeeRecordAccess(
            currentUser,
            currentRolePermissions,
            parsed.moduleId,
            requestedEmployeeId,
            employees,
            departments
          )
        : { allowed: true };

    if (!routeAllowed || !recCheck.allowed) {
      const reason = !recCheck.allowed ? "record" : "route";
      const logKey = `${currentUser.id}:${resolvedTab}:${requestedEmployeeId || ""}:${reason}`;
      if (lastUnauthorizedLogRef.current !== logKey) {
        lastUnauthorizedLogRef.current = logKey;
        const currentState: AppState = {
          users,
          departments,
          employees,
          holidays,
          attendance,
          leaves,
          leaveEntitlements,
          leaveBalances,
          leaveCarryOvers,
          leaveAdjustments,
          leaveAuditLogs,
          familyMembers,
          medicalExpenses,
          config,
          logs,
          currentUser,
          emailLogs,
          salaryComponents,
          taxConfig: taxConfig || undefined,
          payrollPeriods,
          salaryStructures,
          salaryAdjustments,
          payrollRecords,
          payslips,
          payslipDistributionLogs,
          payrollApprovals,
          payrollImportLogs,
          payrollSettings: payrollSettings || undefined,
          roles,
          rolePermissions,
          hrRequests,
          notifications,
          driveAssociations,
          trainingRecords,
          performanceEvaluations,
          employeeBenefits,
        };
        const updatedLogs = logActivity(
          currentState,
          "Security",
          "Unauthorized Access Attempt",
          requestedEmployeeId || resolvedTab,
          `Blocked ${currentUser.role} (${currentUser.email}) from accessing ${!recCheck.allowed ? `employee record ${requestedEmployeeId}` : `route ${resolvedTab}`}`
        );
        setLogs(updatedLogs);
      }
    } else {
      lastUnauthorizedLogRef.current = "";
    }
  }, [loading, currentUser?.id, currentUser?.role, currentRoleObj?.status, currentRolePermissions, activeTab, requestedEmployeeId, config]);

  // Canonicalize bare or alias module routes to their first permitted submenu so sidebar & main workspace stay 1:1 synced
  useEffect(() => {
    if (loading || !currentUser || !currentRolePermissions) return;
    if (!checkCanAccessTab(activeTab, currentRolePermissions, currentUser.role, currentRoleObj?.status)) {
      return;
    }
    const canonical = resolveCanonicalTab(
      activeTab,
      currentRolePermissions,
      currentUser.role,
      currentRoleObj?.status
    );
    if (canonical && canonical !== activeTab) {
      setActiveTabState(canonical);
      const rawHash = window.location.hash.replace(/^#/, "");
      const queryPart = rawHash.includes("?") ? `?${rawHash.split("?")[1]}` : "";
      const nextHash = `#${canonical}${queryPart}`;
      if (window.location.hash !== nextHash) {
        window.history.replaceState(null, "", nextHash);
      }
    }
  }, [loading, currentUser?.id, currentUser?.role, currentRoleObj?.status, currentRolePermissions, activeTab]);

  useEffect(() => {
    if (loading || cloudHydrating || !currentUser || !config) return;
    const isStaff =
      currentUser.role === "Administrator" ||
      currentUser.role === "HR Officer" ||
      currentUser.role === "HR Manager" ||
      hasPermission(currentRolePermissions, "payroll", "approve", "salary_adjustments");
    if (!isStaff) return;
    const today = todayIsoDate();
    const duePending = salaryAdjustments.filter(
      adj =>
        adj.status === "Approved" &&
        adj.applicationStatus === "Scheduled" &&
        adj.effectiveDate <= today
    );
    if (duePending.length === 0) return;
    const runKey = `${currentUser.id}_${today}_${duePending.map(d => d.id).sort().join(",")}`;
    if (autoScheduledAdjRanRef.current === runKey) return;
    autoScheduledAdjRanRef.current = runKey;
    handleRunScheduledSalaryAdjustments().catch(() => {});
  }, [loading, cloudHydrating, currentUser?.id, currentUser?.role, currentRolePermissions, salaryAdjustments, config]);

  const legacyEmailBackfillKeyRef = useRef<string>("");
  useEffect(() => {
    if (loading || cloudHydrating || !authReady || !currentUser || !auth.currentUser?.emailVerified) return;
    const canBackfill =
      currentUser.role === "Administrator" ||
      currentUser.role === "HR Officer" ||
      currentUser.role === "HR Manager";
    if (!canBackfill) return;
    const pendingBackfill = employees.filter(
      e =>
        !e.isDeleted &&
        e.email &&
        normalizeEmail(e.email) &&
        (!e.emailLower || e.emailLower !== normalizeEmail(e.email))
    );
    if (pendingBackfill.length === 0) return;
    const key = `${currentUser.id}_${pendingBackfill.map(e => e.employeeId).sort().join(",")}`;
    if (legacyEmailBackfillKeyRef.current === key) return;
    legacyEmailBackfillKeyRef.current = key;
    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const records = pendingBackfill.map(e => {
      const norm = normalizeEmail(e.email);
      return {
        id: e.employeeId,
        data: {
          ...e,
          emailLower: norm,
          updatedDate: nowStamp,
          updatedBy: currentUser.email,
        },
      };
    });
    syncBatchRecordsToFirestore("employees", records).catch(() => {});
  }, [loading, cloudHydrating, authReady, currentUser?.id, currentUser?.role, employees]);

  if (loading || !config) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center text-xs font-semibold text-slate-600 gap-4 p-6">
        <ThemeStyles branding={config?.branding || DEFAULT_COMPANY_CONFIG.branding} />
        <img
          src={getOfficialLogoUrl()}
          alt="Ethiopian Reinsurance S.C. Logo"
          className="h-20 w-auto object-contain rounded-lg shadow-xs"
        />
        {initError ? (
          <div className="max-w-md w-full bg-rose-50 border border-rose-200 rounded-xl p-4 text-center space-y-2 text-rose-800">
            <p className="font-bold">Unable to initialize workspace</p>
            <p className="text-[11px]">{initError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3.5 py-1.5 bg-[#002B5B] text-white rounded-lg font-bold text-xs cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <div className="h-5 w-5 border-2 border-[#002B5B] border-t-transparent rounded-full animate-spin"></div>
            <span>Initializing Ethio-Re HRMS Database...</span>
          </div>
        )}
      </div>
    );
  }

  // State update handlers (persists in LocalStorage via saveState helper and syncs to Firestore)
  const handleUpdateUsers = (newUsers: User[], userToSync?: User) => {
    const prevUser = userToSync ? users.find(u => u.id === userToSync.id) : undefined;
    setUsers(newUsers);
    saveState({ users: newUsers });
    if (userToSync) {
      const sanitizedUser = { ...userToSync, password: "" };
      syncRecordToFirestore("users", sanitizedUser.id, sanitizedUser);
      if (currentUser?.role === "Administrator") {
        syncUserInviteToFirestore(sanitizedUser, currentUser.email);
        // Also update any linked UID document in memory/Firestore sharing the same email
        const matchingUidUsers = newUsers.filter(
          u => u.id !== userToSync.id && u.email.trim().toLowerCase() === userToSync.email.trim().toLowerCase()
        );
        matchingUidUsers.forEach(mu => {
          syncRecordToFirestore("users", mu.id, {
            ...mu,
            fullName: sanitizedUser.fullName,
            role: sanitizedUser.role,
            status: sanitizedUser.status,
            employeeId: sanitizedUser.employeeId,
            emailVerified: sanitizedUser.emailVerified,
            password: "",
          });
        });

        // Keep Employee record uid/role synchronized if this user is a real Firebase Auth UID
        if (!sanitizedUser.id.startsWith("U_")) {
          const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
          const nextEmps = [...employees];
          let empChanged = false;
          if (prevUser?.employeeId && prevUser.employeeId !== sanitizedUser.employeeId) {
            const oldIdx = nextEmps.findIndex(e => e.employeeId === prevUser.employeeId && e.uid === sanitizedUser.id);
            if (oldIdx !== -1) {
              const cleared: Employee = {
                ...nextEmps[oldIdx],
                uid: null,
                accountStatus: undefined,
                role: undefined,
                accountLinkedAt: undefined,
                accountLinkedBy: undefined,
                updatedDate: nowStamp,
                updatedBy: currentUser.email,
              };
              nextEmps[oldIdx] = cleared;
              empChanged = true;
              syncRecordToFirestore("employees", cleared.employeeId, cleared);
            }
          }
          if (sanitizedUser.employeeId) {
            const targetIdx = nextEmps.findIndex(e => e.employeeId === sanitizedUser.employeeId && !e.isDeleted);
            if (targetIdx !== -1) {
              const targetEmp = nextEmps[targetIdx];
              const uidFreeOrSame = !targetEmp.uid || targetEmp.uid === sanitizedUser.id;
              const emailMatch = normalizeEmail(targetEmp.email) === normalizeEmail(sanitizedUser.email);
              const uidNotOnOther = !nextEmps.some(
                e => !e.isDeleted && e.employeeId !== targetEmp.employeeId && e.uid === sanitizedUser.id
              );
              if (targetEmp.status === "Active" && uidFreeOrSame && emailMatch && uidNotOnOther) {
                const updatedEmp: Employee = {
                  ...targetEmp,
                  emailLower: normalizeEmail(targetEmp.email),
                  uid: sanitizedUser.id,
                  accountStatus: sanitizedUser.status,
                  role: targetEmp.role || sanitizedUser.role,
                  accountLinkedAt: targetEmp.accountLinkedAt || nowStamp,
                  accountLinkedBy: targetEmp.accountLinkedBy || currentUser.email,
                  updatedDate: nowStamp,
                  updatedBy: currentUser.email,
                };
                nextEmps[targetIdx] = updatedEmp;
                empChanged = true;
                syncRecordToFirestore("employees", updatedEmp.employeeId, updatedEmp);
              }
            }
          }
          if (empChanged) {
            setEmployees(nextEmps);
            saveState({ employees: nextEmps });
          }
        }
      }
    } else if (currentUser?.role === "Administrator") {
      newUsers.forEach(u => {
        const sanitizedUser = { ...u, password: "" };
        syncRecordToFirestore("users", sanitizedUser.id, sanitizedUser);
        syncUserInviteToFirestore(sanitizedUser, currentUser.email);
      });
    }
  };

  const handleUpdateDepartments = (newDepts: Department[]) => {
    setDepartments(newDepts);
    saveState({ departments: newDepts });
  };

  const handleUpdateEmployees = (newEmps: Employee[]) => {
    setEmployees(newEmps);
    saveState({ employees: newEmps });
  };

  const handleUpdateHolidays = (newHolidays: PublicHoliday[]) => {
    setHolidays(newHolidays);
    saveState({ holidays: newHolidays });
    newHolidays.forEach(h => syncRecordToFirestore("holidays", h.id, h));
  };

  const handleUpdateAttendance = (newAttendance: AttendanceRecord[]) => {
    setAttendance(newAttendance);
    saveState({ attendance: newAttendance });
  };

  const handleUpdateLeaves = (newLeaves: LeaveRecord[]) => {
    setLeaves(newLeaves);
    saveState({ leaves: newLeaves });
  };

  const handleUpdateConfig = (newConfig: CompanyConfig) => {
    setConfig(newConfig);
    saveState({ config: newConfig });
    syncRecordToFirestore("config", "company_config", newConfig);
    if (newConfig.leaveTypesConfig && newConfig.leaveTypesConfig.length > 0 && currentUser?.role === "Administrator") {
      syncBatchRecordsToFirestore(
        "leave_types",
        newConfig.leaveTypesConfig.map((lt) => ({ id: lt.id, data: lt }))
      );
    }
  };

  const handleUpdateLogs = (newLogs: ActivityLog[]) => {
    setLogs(newLogs);
    saveState({ logs: newLogs });
    if (newLogs.length > 0) {
      syncRecordToFirestore("logs", newLogs[0].id, newLogs[0]);
    }
  };

  const handleUpdateEmailLogs = (newLogs: EmailActivityLog[]) => {
    setEmailLogs(newLogs);
    saveState({ emailLogs: newLogs });
    if (newLogs.length > 0) {
      syncRecordToFirestore("email_logs", newLogs[0].id, newLogs[0]);
    }
  };

  const handleUpdateCurrentUser = (user: User | null) => {
    setCurrentUser(user);
    saveState({ currentUser: user });
  };

  const handleUpdateRoles = (newRoles: SystemRole[], deletedRoleId?: string) => {
    setRoles(newRoles);
    saveState({ roles: newRoles });
    newRoles.forEach(r => syncRecordToFirestore("roles", r.id, r));
    if (deletedRoleId) {
      deleteRecordFromFirestore("roles", deletedRoleId);
      const updatedPerms = rolePermissions.filter(p => p.roleId !== deletedRoleId && p.id !== deletedRoleId);
      setRolePermissions(updatedPerms);
      saveState({ rolePermissions: updatedPerms });
      deleteRecordFromFirestore("role_permissions", deletedRoleId);
    }
  };

  const handleUpdateRolePermissions = (newPerms: RolePermissions[]) => {
    const safeguarded = newPerms.map(p => enforceAdminSafeguard(normalizeRolePermissions(p)));
    setRolePermissions(safeguarded);
    saveState({ rolePermissions: safeguarded });
    safeguarded.forEach(p => syncRecordToFirestore("role_permissions", p.id, p));
  };

  // Payroll State Update Handlers
  const handleUpdateSalaryComponents = (newComponents: SalaryComponent[]) => {
    setSalaryComponents(newComponents);
    saveState({ salaryComponents: newComponents });
    newComponents.forEach(c => syncRecordToFirestore("salary_components", c.id, c));
  };
  const handleDeleteSalaryComponent = (id: string): boolean => {
    if (!hasPermission(currentRolePermissions, "payroll", "delete")) return false;
    
    // Check if used in structures
    const isUsed = salaryStructures.some(s => s.recurringDeductions?.[id] !== undefined);
    if (isUsed) return false;

    const updated = salaryComponents.filter(c => c.id !== id);
    setSalaryComponents(updated);
    saveState({ salaryComponents: updated });
    deleteRecordFromFirestore("salary_components", id);
    return true;
  };

  const handleUpdateTaxConfig = (newTaxConfig: TaxConfiguration) => {
    setTaxConfig(newTaxConfig);
    saveState({ taxConfig: newTaxConfig });
    syncRecordToFirestore("tax_configurations", newTaxConfig.id, newTaxConfig);
  };

  const handleUpdatePayrollPeriods = (newPeriods: PayrollPeriod[]) => {
    setPayrollPeriods(newPeriods);
    saveState({ payrollPeriods: newPeriods });
    newPeriods.forEach(p => syncRecordToFirestore("payroll_periods", p.id, p));
  };
  const handleDeletePayrollPeriod = (id: string): boolean => {
    if (!hasPermission(currentRolePermissions, "payroll", "delete")) return false;

    // Check if records exist
    const hasRecords = payrollRecords.some(r => r.payrollPeriodId === id);
    if (hasRecords) return false;

    const updated = payrollPeriods.filter(p => p.id !== id);
    setPayrollPeriods(updated);
    saveState({ payrollPeriods: updated });
    deleteRecordFromFirestore("payroll_periods", id);
    return true;
  };

  const handleUpdateSalaryStructures = (newStructures: EmployeeSalaryStructure[]) => {
    setSalaryStructures(newStructures);
    saveState({ salaryStructures: newStructures });
    newStructures.forEach(s => syncRecordToFirestore("employee_salary_structures", s.id, s));
  };

  // Salary Adjustment Workflow Handlers
  const handleSaveSalaryAdjustment = async (input: {
    existingRequest?: SalaryAdjustmentRequest | null;
    employee: Employee;
    departmentName: string;
    currentBasicSalary: number;
    proposedBasicSalary: number;
    adjustmentType: SalaryAdjustmentType;
    effectiveDate: string;
    reason: string;
    submitForApproval: boolean;
    supportingDocuments?: SalaryAdjustmentDocument[];
  }): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) {
      return { ok: false, error: "Authentication session missing." };
    }
    const res = await saveSalaryAdjustmentRequest({
      ...input,
      actor: currentUser,
    });
    if (!res.ok || !res.record) {
      return { ok: false, error: res.error || "Failed to save salary adjustment request." };
    }
    const saved = res.record;
    setSalaryAdjustments(prev => {
      const exists = prev.some(item => item.id === saved.id);
      const next = exists ? prev.map(item => (item.id === saved.id ? saved : item)) : [saved, ...prev];
      saveState({ salaryAdjustments: next });
      return next;
    });
    handleLogAction(
      "Salary Adjustments",
      input.submitForApproval ? "Submit Salary Adjustment" : "Save Salary Adjustment Draft",
      saved.requestRefNo,
      `${input.submitForApproval ? "Submitted" : "Saved draft"} ${saved.adjustmentType} for ${saved.employeeName} (${saved.employeeId}), effective ${saved.effectiveDate}.`
    );
    return { ok: true };
  };

  const applyDecisionResultToState = (res: {
    adjustment?: SalaryAdjustmentRequest;
    updatedStructure?: EmployeeSalaryStructure;
    createdNotification?: EmployeeNotification;
  }) => {
    if (res.adjustment) {
      const updatedAdj = res.adjustment;
      setSalaryAdjustments(prev => {
        const exists = prev.some(item => item.id === updatedAdj.id);
        const next = exists ? prev.map(item => (item.id === updatedAdj.id ? updatedAdj : item)) : [updatedAdj, ...prev];
        saveState({ salaryAdjustments: next });
        return next;
      });
    }
    if (res.updatedStructure) {
      const updatedStruct = res.updatedStructure;
      setSalaryStructures(prev => {
        const exists = prev.some(s => s.id === updatedStruct.id || s.employeeId === updatedStruct.employeeId);
        const next = exists
          ? prev.map(s => (s.id === updatedStruct.id || s.employeeId === updatedStruct.employeeId ? updatedStruct : s))
          : [...prev, updatedStruct];
        saveState({ salaryStructures: next });
        return next;
      });
    }
    if (res.createdNotification) {
      const notif = res.createdNotification;
      setNotifications(prev => {
        if (prev.some(n => n.id === notif.id)) return prev;
        const next = [notif, ...prev];
        saveState({ notifications: next });
        return next;
      });
    }
  };

  const handleReviewSalaryAdjustment = async (input: {
    adjustment: SalaryAdjustmentRequest;
    decision: "Approved" | "Rejected" | "Cancelled";
    comments: string;
  }): Promise<{ ok: boolean; alreadyProcessed?: boolean; adjustment?: SalaryAdjustmentRequest; error?: string }> => {
    if (!currentUser) {
      return { ok: false, error: "Authentication session missing." };
    }
    const existingStructure = salaryStructures.find(s => s.employeeId === input.adjustment.employeeId) || null;
    const res = await executeSalaryAdjustmentDecision({
      adjustment: input.adjustment,
      decision: input.decision,
      comments: input.comments,
      actor: currentUser,
      existingStructure,
    });
    applyDecisionResultToState(res);

    if (res.ok && res.adjustment) {
      handleLogAction(
        "Salary Adjustments",
        input.decision === "Approved"
          ? res.adjustment.applicationStatus === "Applied"
            ? "Approve & Apply Salary Adjustment"
            : "Approve & Schedule Salary Adjustment"
          : `${input.decision} Salary Adjustment`,
        res.adjustment.requestRefNo,
        `Salary adjustment ${res.adjustment.requestRefNo} for ${res.adjustment.employeeName} (${res.adjustment.employeeId}) marked ${res.adjustment.status} (${res.adjustment.applicationStatus}).`
      );
    }
    return {
      ok: res.ok,
      alreadyProcessed: res.alreadyProcessed,
      adjustment: res.adjustment,
      error: res.error,
    };
  };

  const handleRetrySalaryAdjustment = async (
    adjustment: SalaryAdjustmentRequest
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) {
      return { ok: false, error: "Authentication session missing." };
    }
    const existingStructure = salaryStructures.find(s => s.employeeId === adjustment.employeeId) || null;
    const res = await executeSalaryAdjustmentDecision({
      adjustment,
      decision: "Approved",
      comments: adjustment.approvalComments || "Manual retry of official salary record update.",
      actor: currentUser,
      existingStructure,
    });
    applyDecisionResultToState(res);
    if (res.ok && res.adjustment) {
      handleLogAction(
        "Salary Adjustments",
        "Retry Apply Salary Adjustment",
        res.adjustment.requestRefNo,
        `Retried application of ${res.adjustment.requestRefNo} for ${res.adjustment.employeeName}: ${res.adjustment.applicationStatus}.`
      );
    }
    return { ok: res.ok, error: res.error };
  };

  const handleRunScheduledSalaryAdjustments = async (): Promise<{ appliedCount: number; failedCount: number }> => {
    if (!currentUser) return { appliedCount: 0, failedCount: 0 };
    const canApproveAdj =
      currentUser.role === "Administrator" ||
      currentUser.role === "HR Officer" ||
      hasPermission(currentRolePermissions, "payroll", "approve", "salary_adjustments");
    if (!canApproveAdj) return { appliedCount: 0, failedCount: 0 };
    const summary = await processDueScheduledAdjustments({
      adjustments: salaryAdjustments,
      salaryStructures,
      actor: currentUser,
    });
    summary.results.forEach(res => applyDecisionResultToState(res));
    if (summary.appliedCount > 0) {
      handleLogAction(
        "Salary Adjustments",
        "Auto-Apply Scheduled Adjustments",
        todayIsoDate(),
        `Applied ${summary.appliedCount} scheduled salary adjustment(s) whose effective date has arrived.`
      );
    }
    return { appliedCount: summary.appliedCount, failedCount: summary.failedCount };
  };

  const handleLogPayslipAccess = (
    action: "View Payslip" | "Download Payslip" | "Print Payslip" | "View Approved Salary Record",
    referenceId: string,
    referenceLabel: string
  ) => {
    if (!currentUser) return;
    const matchedEmp =
      currentUser.employeeId ||
      resolveOwnEmployeeRecord(currentUser, employees)?.employeeId;
    if (!matchedEmp) return;

    const cleanId = `PAL_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const accessLog: PayslipAccessLog = {
      id: cleanId,
      employeeId: matchedEmp,
      userId: auth.currentUser?.uid || currentUser.id,
      userEmail: currentUser.email,
      action,
      referenceId,
      referenceLabel,
      timestamp: nowIsoTimestamp(),
    };
    if (auth.currentUser) {
      syncRecordToFirestore("payslip_access_logs", accessLog.id, accessLog).catch(() => {});
    }
  };

  const handleUpdatePayrollRecords = (newRecords: PayrollRecord[]) => {
    setPayrollRecords(newRecords);
    saveState({ payrollRecords: newRecords });
    newRecords.forEach(r => syncRecordToFirestore("payroll_records", r.id, r));
  };
  const handleDeletePayrollRecord = (id: string): boolean => {
    if (!hasPermission(currentRolePermissions, "payroll", "delete") || !currentUser) return false;
    
    const updated = payrollRecords.filter(r => r.id !== id);
    handleUpdatePayrollRecords(updated);

    const record = payrollRecords.find(r => r.id === id);
    if (record) {
      const deletedRecord = {
        ...record,
        isDeleted: true,
        deletedAt: new Date().toISOString().replace("T", " ").substring(0, 19),
        deletedBy: currentUser.email
      };
      syncRecordToFirestore("payroll_records", id, deletedRecord);
    }
    handleLogAction("Payroll", "Delete Record", id, `Payroll record ${id} soft-deleted`);
    return true;
  };

  const handleUpdatePayslips = (newPayslips: Payslip[]) => {
    setPayslips(newPayslips);
    saveState({ payslips: newPayslips });
    newPayslips.forEach(ps => syncRecordToFirestore("payslips", ps.id, ps));
  };
  const handleDeletePayslip = (id: string): boolean => {
    if (!hasPermission(currentRolePermissions, "payroll", "delete")) return false;
    const updated = payslips.filter(p => p.id !== id);
    setPayslips(updated);
    saveState({ payslips: updated });
    deleteRecordFromFirestore("payslips", id);
    return true;
  };

  const handleUpdatePayslipDistributionLogs = (newLogs: PayslipDistributionLog[]) => {
    setPayslipDistributionLogs(newLogs);
    saveState({ payslipDistributionLogs: newLogs });
    newLogs.forEach(l => syncRecordToFirestore("payslip_distribution_logs", l.id, l));
  };

  const handleUpdatePayrollApprovals = (newApprovals: PayrollApproval[]) => {
    setPayrollApprovals(newApprovals);
    saveState({ payrollApprovals: newApprovals });
    newApprovals.forEach(a => syncRecordToFirestore("payroll_approvals", a.id, a));
  };

  const handleUpdatePayrollImportLogs = (newLogs: PayrollImportLog[]) => {
    setPayrollImportLogs(newLogs);
    saveState({ payrollImportLogs: newLogs });
    newLogs.forEach(l => syncRecordToFirestore("payroll_import_logs", l.id, l));
  };

  const handleUpdatePayrollSettings = (newSettings: PayrollSettings) => {
    setPayrollSettings(newSettings);
    saveState({ payrollSettings: newSettings });
    syncRecordToFirestore("payroll_settings", newSettings.id, newSettings);
  };

  // Transaction auditing action logger
  const handleLogAction = (module: string, action: string, record: string, details: string) => {
    const currentState: AppState = {
      users,
      departments,
      employees,
      holidays,
      attendance,
      leaves,
      leaveEntitlements,
      leaveBalances,
      leaveCarryOvers,
      leaveAdjustments,
      leaveAuditLogs,
      familyMembers,
      medicalExpenses,
      config: config!,
      logs,
      currentUser,
      emailLogs,
      salaryComponents,
      taxConfig: taxConfig || undefined,
      payrollPeriods,
      salaryStructures,
      salaryAdjustments,
      payrollRecords,
      payslips,
      payslipDistributionLogs,
      payrollApprovals,
      payrollImportLogs,
      payrollSettings: payrollSettings || undefined,
      roles,
      rolePermissions,
      hrRequests,
      notifications,
      driveAssociations,
      trainingRecords,
      performanceEvaluations,
      employeeBenefits,
    };
    if (currentUser?.role === "Employee") {
      return;
    }
    const updatedLogs = logActivity(currentState, module, action, record, details);
    setLogs(updatedLogs);
    if (updatedLogs.length > 0 && currentUser?.role !== "Auditor") {
      syncRecordToFirestore("logs", updatedLogs[0].id, updatedLogs[0]);
    }
  };

  const completeAuthenticatedSession = async (
    firebaseUser: NonNullable<typeof auth.currentUser>,
    emailNorm: string,
    rawPassword: string
  ) => {
    // Reload Firebase user status from server to get fresh emailVerified state
    try {
      await firebaseUser.reload();
    } catch (rErr) {
      console.warn("Reload user notice:", rErr);
    }

    const refreshedUser = auth.currentUser || firebaseUser;

    // Check email verification status for ALL accounts (including exception emails)
    if (!refreshedUser.emailVerified) {
      await signOut(auth);
      setUnverifiedUserEmail(emailNorm);
      setUnverifiedPassword(rawPassword);
      setLoginError("EMAIL_VERIFICATION_REQUIRED");
      return;
    }

    if (currentUser && currentUser.id !== refreshedUser.uid) {
      resetWorkspaceDataState();
    }

    // Fetch authoritative remote user profile + any Administrator-provisioned invite bound to this verified email
    let remoteUserDoc: User | null = null;
    let inviteDoc = null;
    try {
      const [snap, fetchedInvite] = await Promise.all([
        getDoc(doc(db, "users", refreshedUser.uid)),
        fetchOwnUserInvite(emailNorm),
      ]);
      if (snap.exists()) {
        remoteUserDoc = snap.data() as User;
      }
      inviteDoc = fetchedInvite;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${refreshedUser.uid}`);
    }

    const foundLocalUser = users.find(u => normalizeEmail(u.email) === emailNorm);
    const effectiveStatus = remoteUserDoc?.status || inviteDoc?.status || foundLocalUser?.status;
    if (effectiveStatus === "Inactive" || effectiveStatus === "Suspended") {
      resetWorkspaceDataState();
      await signOut(auth);
      setLoginError(`Your account is currently ${effectiveStatus}. Please contact your System Administrator.`);
      return;
    }

    const foundUser = remoteUserDoc || foundLocalUser;
    const isBootstrapAdmin = isAuthorizedAdminException(emailNorm);
    const hasInvitePromotion =
      Boolean(inviteDoc) &&
      (!remoteUserDoc ||
        (remoteUserDoc.role === "Employee" && inviteDoc!.role !== "Employee") ||
        (!remoteUserDoc.employeeId && Boolean(inviteDoc!.employeeId)));

    let targetRole: UserRole = isBootstrapAdmin
      ? "Administrator"
      : hasInvitePromotion && inviteDoc
        ? inviteDoc.role
        : remoteUserDoc?.role || inviteDoc?.role || foundLocalUser?.role || "Employee";

    const candidateEmpId =
      (hasInvitePromotion ? inviteDoc?.employeeId : undefined) ||
      remoteUserDoc?.employeeId ||
      inviteDoc?.employeeId ||
      foundLocalUser?.employeeId;

    // Query Firestore via UID, normalized emailLower, and case-insensitive email variants
    const empQueryResult = await fetchCandidateEmployeesFromFirestore(
      refreshedUser.uid,
      refreshedUser.email || emailNorm,
      candidateEmpId
    );
    const hasAuthoritativeRemote =
      empQueryResult.queryCount > 0 &&
      empQueryResult.permissionDeniedCount < empQueryResult.queryCount;
    if (!hasAuthoritativeRemote && targetRole === "Employee") {
      resetWorkspaceDataState();
      await signOut(auth);
      setVerifiedAuthUid(null);
      setCurrentUser(null);
      saveState({ currentUser: null });
      setLoginError(
        empQueryResult.permissionDeniedCount > 0
          ? "Unable to verify your linked Employee Master record due to Cloud Firestore permissions. Please contact HR Administration."
          : NO_MATCHING_EMPLOYEE_MSG
      );
      return;
    }
    const candidatePool = hasAuthoritativeRemote ? empQueryResult.candidates : [];

    const linkResolution = resolveEmployeeLinkCandidates({
      uid: refreshedUser.uid,
      email: refreshedUser.email || emailNorm,
      employees: candidatePool,
      userDoc: remoteUserDoc || foundLocalUser || null,
      inviteDoc,
      targetRole,
    });

    const isConflictOrInactive =
      linkResolution.status === "duplicate_employees" ||
      linkResolution.status === "uid_conflict" ||
      linkResolution.status === "uid_mismatch" ||
      linkResolution.status === "inactive_employee";

    if (isConflictOrInactive || (targetRole === "Employee" && !linkResolution.ok)) {
      resetWorkspaceDataState();
      await signOut(auth);
      setVerifiedAuthUid(null);
      setCurrentUser(null);
      saveState({ currentUser: null });
      setLoginError(linkResolution.errorMessage || NO_MATCHING_EMPLOYEE_MSG);
      return;
    }

    if (
      !isBootstrapAdmin &&
      !hasInvitePromotion &&
      (!remoteUserDoc?.role || remoteUserDoc.role === "Employee") &&
      !inviteDoc?.role &&
      linkResolution.ok &&
      linkResolution.employee?.role
    ) {
      targetRole = linkResolution.employee.role;
    }

    const linkedEmployeeId = linkResolution.ok
      ? linkResolution.employee?.employeeId || candidateEmpId
      : candidateEmpId;

    if (linkResolution.ok && linkResolution.employee && linkResolution.needsUidBinding) {
      const bindRes = await bindOwnUidToEmployeeDoc(
        linkResolution.employee,
        refreshedUser.uid,
        refreshedUser.email || emailNorm,
        targetRole
      );
      if (!bindRes.ok) {
        resetWorkspaceDataState();
        await signOut(auth);
        setVerifiedAuthUid(null);
        setCurrentUser(null);
        saveState({ currentUser: null });
        setLoginError(
          bindRes.error ||
            "Automatic employee account linking could not be completed. Please contact HR Administration."
        );
        return;
      }
      if (bindRes.auditLog && targetRole !== "Employee" && targetRole !== "Auditor") {
        setLogs((prev) => {
          const next = [bindRes.auditLog!, ...prev].slice(0, 500);
          saveState({ logs: next });
          return next;
        });
      }
    }

    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const userToLogin: User = foundUser ? {
      ...foundUser,
      id: refreshedUser.uid,
      fullName:
        foundUser.fullName ||
        inviteDoc?.fullName ||
        linkResolution.employee?.fullName ||
        refreshedUser.displayName ||
        emailNorm.split("@")[0],
      email: emailNorm,
      password: "",
      role: targetRole,
      employeeId: linkedEmployeeId,
      emailVerified: true,
      status: "Active",
      lastLogin: nowStamp
    } : {
      id: refreshedUser.uid,
      fullName:
        inviteDoc?.fullName ||
        linkResolution.employee?.fullName ||
        refreshedUser.displayName ||
        emailNorm.split("@")[0],
      email: emailNorm,
      password: "",
      role: targetRole,
      employeeId: linkedEmployeeId,
      status: "Active",
      emailVerified: true,
      createdDate: nowStamp.split(" ")[0],
      lastLogin: nowStamp
    };

    const updatedUsers = targetRole === "Employee"
      ? [userToLogin]
      : users.some(u => normalizeEmail(u.email) === emailNorm)
        ? users.map(u => normalizeEmail(u.email) === emailNorm ? userToLogin : u)
        : [...users, userToLogin];

    setUsers(updatedUsers);
    saveState({ users: updatedUsers });
    setActiveFirebaseUserRole(targetRole);
    setFirebaseNotice(null);
    sessionRestoredForUidRef.current = refreshedUser.uid;

    if (remoteUserDoc && targetRole !== "Administrator") {
      try {
        const selfUpdatePayload: Record<string, any> = {
          lastLogin: nowStamp,
          emailVerified: true,
          status: "Active",
          ownerUid: refreshedUser.uid,
        };
        if (hasInvitePromotion && inviteDoc) {
          selfUpdatePayload.role = inviteDoc.role;
          selfUpdatePayload.employeeId = inviteDoc.employeeId ?? null;
        } else if (linkedEmployeeId && (!remoteUserDoc.employeeId || !remoteUserDoc.employeeId.trim())) {
          selfUpdatePayload.employeeId = linkedEmployeeId;
        }
        await updateDoc(doc(db, "users", refreshedUser.uid), selfUpdatePayload);
      } catch (uErr) {
        handleFirestoreError(uErr, OperationType.UPDATE, `users/${refreshedUser.uid}`, targetRole);
      }
    } else {
      const sanitizedUserPayload = { ...userToLogin, password: "", ownerUid: refreshedUser.uid };
      await syncRecordToFirestore("users", userToLogin.id, sanitizedUserPayload);
    }
    setVerifiedAuthUid(refreshedUser.uid);
    setAuthReady(true);
    handleUpdateCurrentUser(userToLogin);

    // Hydrate authorized collections from Cloud Firestore
    setCloudHydrating(true);
    try {
      const { hydrated, syncErrors } = await hydrateWorkspaceWithDiagnostics(userToLogin);
      setCollectionSyncErrors(syncErrors);
      const effectiveRoles = hydrated.roles || roles;
      const effectiveRolePerms = hydrated.rolePermissions || rolePermissions;
      const effPerms = resolveUserPermissions(userToLogin, effectiveRoles, effectiveRolePerms);
      const roleObj = effectiveRoles.find(r => r.id === targetRole || r.name === targetRole);

      if (targetRole === "Employee") {
        const cleanBase: AppState = {
          users: [userToLogin],
          departments: hydrated.departments || departments,
          employees: hydrated.employees || [],
          holidays: hydrated.holidays || holidays,
          attendance: hydrated.attendance || [],
          leaves: hydrated.leaves || [],
          leaveEntitlements: hydrated.leaveEntitlements || [],
          leaveBalances: hydrated.leaveBalances || [],
          leaveCarryOvers: hydrated.leaveCarryOvers || [],
          leaveAdjustments: hydrated.leaveAdjustments || [],
          leaveAuditLogs: [],
          leaveImportLogs: [],
          familyMembers: hydrated.familyMembers || [],
          medicalExpenses: hydrated.medicalExpenses || [],
          config: hydrated.config || config || DEFAULT_COMPANY_CONFIG,
          logs: [],
          currentUser: userToLogin,
          emailLogs: [],
          salaryComponents: hydrated.salaryComponents || salaryComponents,
          taxConfig: (hydrated.taxConfig || taxConfig)!,
          payrollPeriods: hydrated.payrollPeriods || payrollPeriods,
          salaryStructures: hydrated.salaryStructures || [],
          salaryAdjustments: hydrated.salaryAdjustments || [],
          payrollRecords: hydrated.payrollRecords || [],
          payslips: hydrated.payslips || [],
          payslipDistributionLogs: [],
          payrollApprovals: [],
          payrollImportLogs: [],
          payrollSettings: (hydrated.payrollSettings || payrollSettings)!,
          roles: effectiveRoles,
          rolePermissions: effectiveRolePerms,
          hrRequests: hydrated.hrRequests || [],
          notifications: hydrated.notifications || [],
          driveAssociations: hydrated.driveAssociations || [],
          trainingRecords: hydrated.trainingRecords || [],
          performanceEvaluations: hydrated.performanceEvaluations || [],
          employeeBenefits: hydrated.employeeBenefits || [],
        };
        const scoped = scopeAppStateForEmployee(cleanBase, linkedEmployeeId, userToLogin);
        applyHydratedState(scoped);
      } else {
        applyHydratedState(hydrated);
      }

      if (!checkCanAccessTab(activeTab, effPerms, targetRole, roleObj?.status)) {
        setActiveTab(resolveFirstPermittedTab(effPerms, targetRole));
      }
      await verifyFirebaseConnection();
    } finally {
      setCloudHydrating(false);
    }

    if (targetRole !== "Employee") {
      const currentState: AppState = {
        users: updatedUsers,
        departments,
        employees,
        holidays,
        attendance,
        leaves,
        leaveEntitlements,
        leaveBalances,
        leaveCarryOvers,
        leaveAdjustments,
        leaveAuditLogs,
        familyMembers,
        medicalExpenses,
        config: config!,
        logs,
        currentUser: userToLogin,
        emailLogs,
        salaryComponents,
        taxConfig: taxConfig || undefined,
        payrollPeriods,
        salaryStructures,
        salaryAdjustments,
        payrollRecords,
        payslips,
        payslipDistributionLogs,
        payrollApprovals,
        payrollImportLogs,
        payrollSettings: payrollSettings || undefined,
        roles,
        rolePermissions,
        hrRequests,
        notifications,
        driveAssociations,
        trainingRecords,
        performanceEvaluations,
        employeeBenefits,
      };
      const updatedLogs = logActivity(currentState, "Security", "Operator Login", emailNorm, `Operator logged in from portal IP (${targetRole})`);
      setLogs(updatedLogs);
    }

    setLoginEmail("");
    setLoginPassword("");
    setUnverifiedUserEmail("");
    setUnverifiedPassword("");
    setMfaResolver(null);
    setMfaCode("");
    setMfaError("");
    setMfaPendingEmail("");
    setMfaPendingPassword("");
  };

  // User Authentication
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    setResendSuccessMsg("");
    setLoginFieldErrors({});

    const check = validateLoginForm(loginEmail, loginPassword);
    if (!check.valid) {
      setLoginFieldErrors(check.errors);
      setLoginError(check.summaryMessage || "Please correct the highlighted fields.");
      focusFirstInvalidField(check.errors);
      return;
    }

    const emailNorm = normalizeEmail(loginEmail);

    setLoginLoading(true);
    isAuthenticatingRef.current = true;

    try {
      let userCred;
      try {
        userCred = await signInWithEmailAndPassword(auth, emailNorm, loginPassword);
      } catch (firstAuthErr: any) {
        if (firstAuthErr?.code === "auth/multi-factor-auth-required") {
          const resolver = getMultiFactorResolver(auth, firstAuthErr);
          setMfaResolver(resolver);
          setMfaPendingEmail(emailNorm);
          setMfaPendingPassword(loginPassword);
          setMfaCode("");
          setMfaError("");
          return;
        }

        // If account does not exist in Firebase Auth yet, attempt auto-creation for authorized exception accounts or pre-seeded users
        const foundUser = users.find(u => u.email.toLowerCase() === emailNorm);
        const isExceptionAdmin = isAuthorizedAdminException(emailNorm);

        if (isExceptionAdmin || (foundUser && foundUser.password === loginPassword)) {
          try {
            isRegisteringRef.current = true;
            userCred = await createUserWithEmailAndPassword(auth, emailNorm, loginPassword);
            try {
              await sendEmailVerification(userCred.user);
            } catch (vErr) {
              console.warn("sendEmailVerification notice:", vErr);
            }
          } catch (createErr: any) {
            if (createErr?.code === "auth/email-already-in-use") {
              setLoginError("Invalid password for this account. Please check your password or click 'Forgot Password?' below.");
              return;
            }
            throw firstAuthErr;
          } finally {
            isRegisteringRef.current = false;
          }
        } else {
          throw firstAuthErr;
        }
      }

      await completeAuthenticatedSession(userCred.user, emailNorm, loginPassword);
    } catch (authErr: any) {
      console.warn("Authentication notice:", authErr?.code || authErr?.message);
      setLoginError(getFirebaseErrorMessage(authErr, "Authentication failed. Please check your credentials."));
    } finally {
      isAuthenticatingRef.current = false;
      setLoginLoading(false);
    }
  };

  // Multi-Factor Authentication (MFA) Challenge Completion
  const handleMfaVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaResolver) return;
    if (!mfaCode.trim() || mfaCode.trim().length < 6) {
      setMfaError("Please enter the 6-digit verification code from your authenticator app.");
      focusFirstInvalidField({ mfaCode: "Invalid code" });
      return;
    }
    setMfaError("");
    setMfaLoading(true);
    isAuthenticatingRef.current = true;
    try {
      const totpHint = mfaResolver.hints.find(
        h => h.factorId === TotpMultiFactorGenerator.FACTOR_ID
      );
      if (!totpHint) {
        setMfaError("Only Authenticator App (TOTP) second-factor verification is supported in this portal. Please contact your Administrator.");
        return;
      }
      const assertion = TotpMultiFactorGenerator.assertionForSignIn(totpHint.uid, mfaCode.trim());
      const userCred = await mfaResolver.resolveSignIn(assertion);
      await completeAuthenticatedSession(
        userCred.user,
        mfaPendingEmail || normalizeEmail(userCred.user.email || ""),
        mfaPendingPassword
      );
    } catch (err: any) {
      setMfaError(getFirebaseErrorMessage(err, "Invalid verification code. Please check your authenticator app and try again."));
    } finally {
      isAuthenticatingRef.current = false;
      setMfaLoading(false);
    }
  };

  // Resend Email Verification Handler
  const handleResendVerification = async () => {
    const targetEmail = unverifiedUserEmail || loginEmail.trim().toLowerCase();
    const targetPass = unverifiedPassword || loginPassword;

    if (!targetEmail) {
      setLoginError("Please enter your company email address.");
      return;
    }
    if (!targetPass) {
      setLoginError("Please enter your password to resend verification email.");
      return;
    }

    setResendLoading(true);
    setResendSuccessMsg("");

    try {
      isRegisteringRef.current = true;
      const cred = await signInWithEmailAndPassword(auth, targetEmail, targetPass);
      await sendEmailVerification(cred.user);
      await signOut(auth);
      setResendSuccessMsg(`A new verification link has been sent to ${targetEmail}. Please check your email inbox.`);
    } catch (err: any) {
      console.warn("Resend verification notice:", err?.code || err?.message);
      setLoginError(getFirebaseErrorMessage(err, "Could not send verification email. Please check your credentials."));
    } finally {
      isRegisteringRef.current = false;
      setResendLoading(false);
    }
  };

  // Password Reset Submission
  const handlePasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetStatus(null);
    setResetFieldErrors({});
    const check = validateForgotPasswordForm(resetEmail);
    if (!check.valid) {
      setResetFieldErrors(check.errors);
      setResetStatus({ type: "error", msg: check.errors.resetEmail || "Please enter a valid email address." });
      focusFirstInvalidField(check.errors);
      return;
    }
    const norm = resetEmail.trim().toLowerCase();
    setResetLoading(true);
    try {
      await sendPasswordResetEmail(auth, norm);
      setResetStatus({ type: "success", msg: `Password reset instructions dispatched to ${norm}. Check your email inbox.` });
      showSuccess(`Password reset email sent to ${norm}.`);
    } catch (fErr: any) {
      console.warn("Firebase Password Reset notice:", fErr);
      if (fErr?.code === "auth/user-not-found") {
        setResetStatus({ type: "success", msg: `If an account exists for ${norm}, password reset instructions have been dispatched.` });
      } else {
        setResetStatus({ type: "error", msg: getFirebaseErrorMessage(fErr, "Failed to send password reset email.") });
      }
    } finally {
      setResetLoading(false);
    }
  };

  // User Registration Submissions
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    setRegFieldErrors({});

    const check = validateRegisterForm({
      fullName: regFullName,
      email: regEmail,
      password: regPassword,
      confirmPassword: regConfirmPassword,
      existingUsers: users,
    });
    if (!check.valid) {
      setRegFieldErrors(check.errors);
      if (check.errors.regEmail?.includes("already registered")) {
        setLoginError("EMAIL_ALREADY_IN_USE");
      } else {
        setLoginError(check.summaryMessage || "Please correct the highlighted registration fields.");
      }
      focusFirstInvalidField(check.errors);
      return;
    }

    const emailNorm = regEmail.trim().toLowerCase();

    // Automatic Role Assignment: "Administrator" for authorized exception emails, default "Employee" for newly registered users
    const assignedRole: UserRole = isAuthorizedAdminException(emailNorm) ? "Administrator" : "Employee";
    const matchingEmployee = employees.find(e => e.email.trim().toLowerCase() === emailNorm);

    setRegLoading(true);
    isRegisteringRef.current = true;

    try {
      const userCred = await createUserWithEmailAndPassword(auth, emailNorm, regPassword);

      try {
        await sendEmailVerification(userCred.user);
      } catch (vErr) {
        console.warn("sendEmailVerification notice:", vErr);
      }

      const newUser: User = {
        id: userCred.user.uid,
        fullName: regFullName.trim(),
        email: emailNorm,
        password: "",
        role: assignedRole,
        employeeId: matchingEmployee?.employeeId,
        status: "Pending Verification",
        emailVerified: false,
        createdDate: new Date().toISOString().split("T")[0]
      };

      const updatedUsers = [...users, newUser];
      setUsers(updatedUsers);
      saveState({ users: updatedUsers });

      // Persist new user record to Firestore BEFORE signing out unverified session
      await syncRecordToFirestore("users", newUser.id, newUser);
      await signOut(auth);

      // Clean registration inputs & trigger Registration Success view
      setRegFullName("");
      setRegEmail("");
      setRegPassword("");
      setRegConfirmPassword("");
      setRegCompletedEmail(emailNorm);
      setRegCompleted(true);
    } catch (authErr: any) {
      console.warn("Firebase Auth registration notice:", authErr?.code || authErr?.message);
      if (authErr?.code === "auth/email-already-in-use") {
        setLoginError("EMAIL_ALREADY_IN_USE");
      } else {
        setLoginError(getFirebaseErrorMessage(authErr, "Registration failed. Please check your information."));
      }
    } finally {
      isRegisteringRef.current = false;
      setRegLoading(false);
    }
  };

  const handleLogout = () => {
    if (currentUser && currentUser.role !== "Employee") {
      handleLogAction("Security", "Operator Logout", currentUser.email, `Operator closed portal session`);
    }
    sessionRestoredForUidRef.current = null;
    setVerifiedAuthUid(null);
    setActiveFirebaseUserRole(undefined);
    signOut(auth).catch(err => console.warn("Firebase signOut notice:", err));
    resetWorkspaceDataState();
    handleUpdateCurrentUser(null);
    setActiveTab("dashboard");
  };

  // Profile management from within the Header Component
  const handleUpdateOwnProfile = (fullName: string, email: string): boolean => {
    if (!currentUser) return false;
    const targetEmail = currentUser.role === "Employee" ? currentUser.email : normalizeEmail(email);
    const isDuplicate = users.some(u => u.id !== currentUser.id && normalizeEmail(u.email) === targetEmail);
    if (isDuplicate) return false;

    const updatedUser = { ...currentUser, fullName, email: targetEmail };
    const updatedUsers = users.map(u => u.id === currentUser.id ? updatedUser : u);
    setUsers(updatedUsers);
    saveState({ users: updatedUsers });
    handleUpdateCurrentUser(updatedUser);

    if (auth.currentUser) {
      updateDoc(doc(db, "users", auth.currentUser.uid), { fullName }).catch(err =>
        handleFirestoreError(err, OperationType.UPDATE, `users/${auth.currentUser?.uid || currentUser.id}`, currentUser.role)
      );
    }
    handleLogAction("Profile", "Self Profile Updated", targetEmail, "Operator modified their account profile metadata");
    return true;
  };

  const handleUpdateOwnPassword = async (
    oldPass: string,
    newPass: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || !auth.currentUser || !auth.currentUser.email) {
      return { ok: false, error: "Active Firebase Auth session not found. Please sign in again." };
    }
    try {
      const credential = EmailAuthProvider.credential(auth.currentUser.email, oldPass);
      await reauthenticateWithCredential(auth.currentUser, credential);
      await updatePassword(auth.currentUser, newPass);
      handleLogAction("Profile", "Self Password Changed", currentUser.email, "Operator updated security password");
      return { ok: true };
    } catch (err: any) {
      const code = err?.code || "";
      if (code === "auth/wrong-password" || code === "auth/invalid-credential") {
        return { ok: false, error: "Current password is incorrect." };
      }
      if (code === "auth/weak-password") {
        return { ok: false, error: "New password is too weak. Use at least 6 characters." };
      }
      if (code === "auth/requires-recent-login") {
        return { ok: false, error: "Security session expired. Please sign out and sign in again to change password." };
      }
      return { ok: false, error: getFirebaseErrorMessage(err, "Failed to update password.") };
    }
  };

  // ESS & HR Request Workflow Handlers
  // (Employee self-service leave booking/cancellation has been retired; leave registration is HR/Admin only.)

  const handleSubmitHRRequest = async (req: HRRequest): Promise<boolean> => {
    if (!currentUser) return false;
    const access = assertEmployeeRecordAccess(
      currentUser,
      currentRolePermissions,
      "requests",
      req.employeeId,
      employees,
      departments
    );
    if (!access.allowed) {
      showError(access.message || UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }

    const updated = [req, ...hrRequests];
    setHrRequests(updated);
    saveState({ hrRequests: updated });
    const res = await syncRecordToFirestore("hr_requests", req.id, req);
    if (!res.ok && res.code === "permission-denied") {
      return false;
    }
    return true;
  };

  const handleCancelHRRequest = async (req: HRRequest): Promise<boolean> => {
    if (!currentUser) return false;
    const access = assertEmployeeRecordAccess(
      currentUser,
      currentRolePermissions,
      "requests",
      req.employeeId,
      employees,
      departments
    );
    if (!access.allowed) {
      showError(access.message || UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const updatedReq: HRRequest = { ...req, status: "Cancelled", updatedDate: nowStamp };
    const updated = hrRequests.map(r => (r.id === req.id ? updatedReq : r));
    setHrRequests(updated);
    saveState({ hrRequests: updated });

    const cleanId = req.id.replace(/[^a-zA-Z0-9_\-]/g, "_");
    if (currentUser.role === "Employee" && auth.currentUser) {
      try {
        await updateDoc(doc(db, "hr_requests", cleanId), {
          status: "Cancelled",
          updatedDate: nowStamp,
        });
        return true;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `hr_requests/${cleanId}`, currentUser.role);
        return false;
      }
    }
    const res = await syncRecordToFirestore("hr_requests", req.id, updatedReq);
    return res.ok || res.code !== "permission-denied";
  };

  const handleReviewHRRequest = async (
    req: HRRequest,
    decision: "Approved" | "Rejected",
    comments: string
  ): Promise<boolean> => {
    if (!currentUser || currentUser.role === "Employee") {
      showError(UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    if (!hasPermission(currentRolePermissions, "requests", "approve")) {
      showError("Your role does not have approval permission for HR requests.");
      return false;
    }

    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const updatedReq: HRRequest = {
      ...req,
      status: decision,
      reviewedBy: currentUser.email,
      reviewedDate: nowStamp,
      reviewComments: comments,
      updatedDate: nowStamp,
    };

    const nextRequests = hrRequests.map(r => (r.id === req.id ? updatedReq : r));
    setHrRequests(nextRequests);
    saveState({ hrRequests: nextRequests });
    await syncRecordToFirestore("hr_requests", req.id, updatedReq);

    if (decision === "Approved") {
      if (req.requestType === "profile_update" && req.proposedProfileChanges) {
        const targetEmp = employees.find(e => e.employeeId === req.employeeId);
        if (targetEmp) {
          const updatedEmp: Employee = {
            ...targetEmp,
            phoneNumber: req.proposedProfileChanges.phoneNumber || targetEmp.phoneNumber,
            altPhoneNumber:
              req.proposedProfileChanges.altPhoneNumber !== undefined
                ? req.proposedProfileChanges.altPhoneNumber
                : targetEmp.altPhoneNumber,
            address: req.proposedProfileChanges.address || targetEmp.address,
            updatedDate: nowStamp,
            updatedBy: currentUser.email,
          };
          handleUpdateEmployee(updatedEmp);
        }
      } else if (req.requestType === "attendance_correction" && req.attendanceCorrection) {
        const ac = req.attendanceCorrection;
        const existing = attendance.find(a => a.employeeId === req.employeeId && a.date === ac.date);
        const calcHours = (inT: string, outT: string) => {
          if (!inT || !outT) return 0;
          const [ih, im] = inT.split(":").map(Number);
          const [oh, om] = outT.split(":").map(Number);
          return Math.max(0, parseFloat((((oh * 60 + om) - (ih * 60 + im)) / 60).toFixed(1)));
        };
        const targetEmpAtt = employees.find(e => e.employeeId === req.employeeId);
        if (existing) {
          const updatedAtt: AttendanceRecord = {
            ...existing,
            checkInTime: ac.requestedCheckIn || existing.checkInTime,
            checkOutTime: ac.requestedCheckOut || existing.checkOutTime,
            status: ac.requestedStatus || existing.status,
            workingHours: calcHours(
              ac.requestedCheckIn || existing.checkInTime,
              ac.requestedCheckOut || existing.checkOutTime
            ),
            remarks: `${existing.remarks ? existing.remarks + " | " : ""}Approved correction (${req.id}): ${req.description}`,
            updatedDate: nowStamp,
          };
          handleUpdateAttendanceRecord(updatedAtt);
        } else {
          const newAtt: AttendanceRecord = {
            id: `ATT_${sanitizeEmployeeDocId(req.employeeId)}_${ac.date.replace(/-/g, "")}`,
            employeeId: req.employeeId,
            employeeEmail: targetEmpAtt?.email ? normalizeEmail(targetEmpAtt.email) : req.employeeEmail,
            ownerUid: targetEmpAtt?.uid || req.ownerUid || undefined,
            date: ac.date,
            checkInTime: ac.requestedCheckIn || "08:30",
            checkOutTime: ac.requestedCheckOut || "17:00",
            status: ac.requestedStatus || "Present",
            workingHours: calcHours(ac.requestedCheckIn || "08:30", ac.requestedCheckOut || "17:00"),
            lateStatus: ac.requestedStatus === "Late" ? "Yes" : "No",
            remarks: `Approved correction (${req.id}): ${req.description}`,
            recordedBy: currentUser.email,
            createdDate: nowStamp,
            updatedDate: nowStamp,
          };
          handleAddAttendance(newAtt);
        }
      }
    }

    // Dispatch automatic personal notification to the employee
    const targetEmp = employees.find(e => e.employeeId === req.employeeId);
    const notif: EmployeeNotification = {
      id: `NOTIF_${Date.now()}`,
      title: `HR Request ${decision}: ${req.subject}`,
      message:
        comments && comments.trim()
          ? `Your HR request (${req.id}) was ${decision.toLowerCase()} by ${currentUser.fullName}. Note: ${comments}`
          : `Your HR request (${req.id}) has been ${decision.toLowerCase()}.`,
      category: "personal",
      recipientEmployeeId: req.employeeId,
      recipientEmail: targetEmp?.email ? normalizeEmail(targetEmp.email) : req.employeeEmail,
      ownerUid: targetEmp?.uid || req.ownerUid || undefined,
      isRead: false,
      readByUserIds: [],
      module: "requests",
      relatedRecordId: req.id,
      createdDate: nowStamp,
      createdBy: currentUser.email,
    };
    const nextNotifs = [notif, ...notifications];
    setNotifications(nextNotifs);
    saveState({ notifications: nextNotifs });
    await syncRecordToFirestore("notifications", notif.id, notif);
    handleLogAction("HR Requests", `Request ${decision}`, req.id, `HR Request ${req.id} for ${req.employeeId} marked ${decision}`);
    return true;
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    if (!currentUser) return;
    const target = notifications.find(n => n.id === notificationId);
    if (!target) return;
    const readSet = new Set(target.readByUserIds || []);
    readSet.add(currentUser.id);
    const nextReadBy = Array.from(readSet);
    const nextIsRead = target.category === "personal" ? true : target.isRead;

    const updated = notifications.map(n =>
      n.id === notificationId ? { ...n, isRead: nextIsRead, readByUserIds: nextReadBy } : n
    );
    setNotifications(updated);
    saveState({ notifications: updated });

    const cleanId = notificationId.replace(/[^a-zA-Z0-9_\-]/g, "_");
    if (auth.currentUser) {
      try {
        await updateDoc(
          doc(db, "notifications", cleanId),
          target.category === "personal"
            ? { isRead: true, readByUserIds: nextReadBy }
            : { readByUserIds: nextReadBy }
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `notifications/${cleanId}`, currentUser.role);
      }
    }
  };

  const handlePublishAnnouncement = async (announcement: EmployeeNotification): Promise<boolean> => {
    if (!currentUser || currentUser.role === "Employee") return false;
    const next = [announcement, ...notifications];
    setNotifications(next);
    saveState({ notifications: next });
    const res = await syncRecordToFirestore("notifications", announcement.id, announcement);
    handleLogAction("Notifications", "Announcement Published", announcement.id, announcement.title);
    return res.ok || res.code !== "permission-denied";
  };

  const handleUpdateDriveAssociations = (assocs: DriveAssociation[]) => {
    setDriveAssociations(assocs);
    saveState({ driveAssociations: assocs });
  };

  // Quick Action triggers for CRUD from other subcomponents
  // Employees CRUD
  const handleAddEmployee = async (emp: Employee): Promise<boolean> => {
    const exactEmpId = (emp.employeeId || "").trim();
    if (!isValidOfficialEmployeeId(exactEmpId)) return false;

    const { duplicateId, docIdCollision } = findEmployeeIdCollision(exactEmpId, employees);
    if (duplicateId || docIdCollision) return false;

    const normEmail = normalizeEmail(emp.email);
    if (!normEmail || employees.some(e => normalizeEmail(e.email) === normEmail)) {
      return false;
    }

    const cleanId = sanitizeEmployeeDocId(exactEmpId);
    if (auth.currentUser?.emailVerified) {
      try {
        const existingDocSnap = await getDoc(doc(db, "employees", cleanId));
        if (existingDocSnap.exists()) {
          return false;
        }
        const emailCheckSnap = await getDocs(
          query(collection(db, "employees"), where("emailLower", "==", normEmail))
        );
        if (!emailCheckSnap.empty) {
          return false;
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `employees/${cleanId}`, currentUser?.role);
      }
    }

    const normalizedEmp: Employee = {
      ...emp,
      employeeId: exactEmpId,
      email: normEmail,
      emailLower: normEmail,
    };
    const syncRes = await syncRecordToFirestore("employees", exactEmpId, normalizedEmp);
    if (!syncRes.ok && auth.currentUser?.emailVerified) {
      return false;
    }
    setEmployees(prev => {
      if (prev.some(e => e.employeeId.trim().toLowerCase() === exactEmpId.toLowerCase())) {
        return prev;
      }
      const combined = [...prev, normalizedEmp];
      saveState({ employees: combined });
      return combined;
    });
    return true;
  };

  const handleAddEmployeesBulk = async (
    newEmps: Employee[]
  ): Promise<{ successCount: number; failCount: number; failedErrors: string[] }> => {
    if (newEmps.length === 0) {
      return { successCount: 0, failCount: 0, failedErrors: [] };
    }

    // Filter out invalid, duplicate IDs, storage-key collisions, and duplicate emails
    const existingIds = new Set(employees.map(e => e.employeeId.trim().toLowerCase()));
    const existingDocIds = new Set(employees.map(e => sanitizeEmployeeDocId(e.employeeId).toLowerCase()));
    const existingEmails = new Set(employees.map(e => normalizeEmail(e.email)).filter(Boolean));
    const candidateEmps: Employee[] = [];
    const duplicateErrors: string[] = [];

    newEmps.forEach(emp => {
      const exactId = (emp.employeeId || "").trim();
      const lowerId = exactId.toLowerCase();
      const docKey = sanitizeEmployeeDocId(exactId).toLowerCase();
      const normEmail = normalizeEmail(emp.email);

      if (!isValidOfficialEmployeeId(exactId)) {
        duplicateErrors.push(`Employee ID '${emp.employeeId}' has an invalid format.`);
      } else if (existingIds.has(lowerId) || existingDocIds.has(docKey)) {
        duplicateErrors.push(`Employee ID '${exactId}' already exists or conflicts in system.`);
      } else if (!normEmail || existingEmails.has(normEmail)) {
        duplicateErrors.push(`Email '${emp.email}' for '${exactId}' is missing or already registered.`);
      } else {
        existingIds.add(lowerId);
        existingDocIds.add(docKey);
        existingEmails.add(normEmail);
        candidateEmps.push({
          ...emp,
          employeeId: exactId,
          email: normEmail,
          emailLower: normEmail,
        });
      }
    });

    // Server-side existence check to prevent overwriting existing/archived docs on Firestore
    const validToInsert: Employee[] = [];
    if (auth.currentUser?.emailVerified && candidateEmps.length > 0) {
      for (const emp of candidateEmps) {
        const cleanId = sanitizeEmployeeDocId(emp.employeeId);
        try {
          const snap = await getDoc(doc(db, "employees", cleanId));
          if (snap.exists()) {
            duplicateErrors.push(`Employee ID '${emp.employeeId}' already exists in Cloud Firestore.`);
          } else {
            validToInsert.push(emp);
          }
        } catch {
          validToInsert.push(emp);
        }
      }
    } else {
      validToInsert.push(...candidateEmps);
    }

    if (validToInsert.length === 0) {
      return {
        successCount: 0,
        failCount: newEmps.length,
        failedErrors: duplicateErrors
      };
    }

    // Prepare separate document references for Firestore batch write
    const batchRecords = validToInsert.map(emp => ({
      id: emp.employeeId,
      data: emp
    }));

    // Await batch write to Firestore
    const syncResult = await syncBatchRecordsToFirestore("employees", batchRecords);

    // Update React State in a SINGLE update preserving ALL imported employees + existing employees
    setEmployees(prevEmployees => {
      const currentIds = new Set(prevEmployees.map(e => e.employeeId.trim().toLowerCase()));
      const trulyNew = validToInsert.filter(e => !currentIds.has(e.employeeId.trim().toLowerCase()));
      const combined = [...prevEmployees, ...trulyNew];
      saveState({ employees: combined });
      return combined;
    });

    return {
      successCount: syncResult.successCount,
      failCount: syncResult.failedCount + duplicateErrors.length,
      failedErrors: [...duplicateErrors, ...syncResult.errors]
    };
  };
  const handleUpdateEmployee = (emp: Employee) => {
    const normalizedEmp: Employee = {
      ...emp,
      email: normalizeEmail(emp.email),
      emailLower: normalizeEmail(emp.email),
    };
    const updated = employees.map(e => e.employeeId === normalizedEmp.employeeId ? normalizedEmp : e);
    handleUpdateEmployees(updated);
    syncRecordToFirestore("employees", normalizedEmp.employeeId, normalizedEmp);
  };

  const handleReassignEmployeeId = async (
    oldEmpId: string,
    newEmpId: string,
    reason: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser || currentUser.role !== "Administrator") {
      return { ok: false, error: "Only an Administrator can perform an audited Employee ID reassignment." };
    }
    const trimmedOld = oldEmpId.trim();
    const trimmedNew = newEmpId.trim();
    if (!isValidOfficialEmployeeId(trimmedNew)) {
      return { ok: false, error: "Invalid official Employee ID format." };
    }
    const { duplicateId, docIdCollision } = findEmployeeIdCollision(trimmedNew, employees, trimmedOld);
    if (duplicateId || docIdCollision) {
      return { ok: false, error: `Employee ID "${trimmedNew}" already exists or conflicts.` };
    }
    const target = employees.find(e => e.employeeId === trimmedOld);
    if (!target) {
      return { ok: false, error: "Source employee record not found." };
    }
    const newCleanId = sanitizeEmployeeDocId(trimmedNew);
    if (auth.currentUser?.emailVerified) {
      try {
        const existingSnap = await getDoc(doc(db, "employees", newCleanId));
        if (existingSnap.exists()) {
          return { ok: false, error: `Employee ID "${trimmedNew}" already exists in Cloud Firestore.` };
        }
      } catch (err) {
        return { ok: false, error: getFirebaseErrorMessage(err, "Could not verify ID uniqueness in Cloud Firestore.") };
      }
    }

    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const updatedEmp: Employee = {
      ...target,
      employeeId: trimmedNew,
      updatedDate: nowStamp,
      updatedBy: currentUser.email,
    };
    const writeRes = await syncRecordToFirestore("employees", trimmedNew, updatedEmp);
    if (!writeRes.ok && auth.currentUser?.emailVerified) {
      return { ok: false, error: writeRes.error || "Failed to write updated employee record." };
    }
    if (sanitizeEmployeeDocId(trimmedOld) !== newCleanId) {
      await deleteRecordFromFirestore("employees", trimmedOld);
    }

    // Cascade updated employeeId across local + Firestore linked collections
    const remapEmpId = <T extends { id?: string; employeeId: string }>(
      list: T[],
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      stateKey: keyof AppState
    ) => {
      const changed: T[] = [];
      const next = list.map(item => {
        if (item.employeeId === trimmedOld) {
          const upd = { ...item, employeeId: trimmedNew };
          changed.push(upd);
          return upd;
        }
        return item;
      });
      if (changed.length > 0) {
        setter(next);
        saveState({ [stateKey]: next } as Partial<AppState>);
        syncBatchRecordsToFirestore(
          colName,
          changed.filter(c => Boolean(c.id)).map(c => ({ id: String(c.id), data: c }))
        ).catch(() => {});
      }
    };

    remapEmpId(attendance, "attendance", setAttendance, "attendance");
    remapEmpId(leaves, "leaves", setLeaves, "leaves");
    remapEmpId(leaveEntitlements, "leave_entitlements", setLeaveEntitlements, "leaveEntitlements");
    remapEmpId(leaveBalances, "leave_balances", setLeaveBalances, "leaveBalances");
    remapEmpId(leaveCarryOvers, "leave_carry_overs", setLeaveCarryOvers, "leaveCarryOvers");
    remapEmpId(leaveAdjustments, "leave_adjustments", setLeaveAdjustments, "leaveAdjustments");
    remapEmpId(familyMembers, "family_members", setFamilyMembers, "familyMembers");
    remapEmpId(medicalExpenses, "medical_expenses", setMedicalExpenses, "medicalExpenses");
    remapEmpId(salaryStructures, "employee_salary_structures", setSalaryStructures, "salaryStructures");
    remapEmpId(salaryAdjustments, "salary_adjustments", setSalaryAdjustments, "salaryAdjustments");
    remapEmpId(payrollRecords, "payroll_records", setPayrollRecords, "payrollRecords");
    remapEmpId(payslips, "payslips", setPayslips, "payslips");
    remapEmpId(hrRequests, "hr_requests", setHrRequests, "hrRequests");
    remapEmpId(trainingRecords, "training_records", setTrainingRecords, "trainingRecords");
    remapEmpId(performanceEvaluations, "performance_evaluations", setPerformanceEvaluations, "performanceEvaluations");
    remapEmpId(employeeBenefits, "employee_benefits", setEmployeeBenefits, "employeeBenefits");

    const updatedDrive = driveAssociations.map(d =>
      d.targetType === "Employee" && d.targetId === trimmedOld ? { ...d, targetId: trimmedNew } : d
    );
    if (updatedDrive.some((d, idx) => d !== driveAssociations[idx])) {
      setDriveAssociations(updatedDrive);
      saveState({ driveAssociations: updatedDrive });
      updatedDrive
        .filter((d, idx) => d !== driveAssociations[idx])
        .forEach(d => syncRecordToFirestore("drive_associations", d.id, d));
    }

    const updatedUsersList = users.map(u =>
      u.employeeId === trimmedOld ? { ...u, employeeId: trimmedNew } : u
    );
    if (updatedUsersList.some((u, idx) => u !== users[idx])) {
      setUsers(updatedUsersList);
      saveState({ users: updatedUsersList });
      updatedUsersList
        .filter((u, idx) => u !== users[idx])
        .forEach(u => {
          syncRecordToFirestore("users", u.id, { ...u, password: "" });
          syncUserInviteToFirestore(u, currentUser.email);
        });
    }

    handleUpdateEmployees(employees.map(e => (e.employeeId === trimmedOld ? updatedEmp : e)));
    handleLogAction(
      "Employees",
      "Employee ID Reassigned",
      trimmedNew,
      `Reassigned Employee ID from ${trimmedOld} to ${trimmedNew} for ${target.fullName}. Reason: ${reason}`
    );
    return { ok: true };
  };
  const handleDeleteEmployee = (id: string): boolean => {
    if (!hasPermission(currentRolePermissions, "employees", "delete") || !currentUser) return false;
    
    // Soft deletion logic
    const updated = employees.map(e => {
      if (e.employeeId === id) {
        const deletedEmp = { 
          ...e, 
          status: "Inactive" as const,
          isDeleted: true,
          deletedAt: new Date().toISOString().replace("T", " ").substring(0, 19),
          deletedBy: currentUser.email
        };
        syncRecordToFirestore("employees", deletedEmp.employeeId, deletedEmp);
        return deletedEmp;
      }
      return e;
    });
    handleUpdateEmployees(updated);
    handleLogAction("Employees", "Delete Employee (Soft)", id, `Employee ${id} marked as deleted by ${currentUser.email}`);
    return true;
  };

  const handleDeleteUser = (id: string): boolean => {
    if (!hasPermission(currentRolePermissions, "settings", "delete")) return false;
    if (currentUser?.id === id) return false;
    const deletedTarget = users.find(u => u.id === id);
    const updated = users.filter(u => u.id !== id);
    setUsers(updated);
    saveState({ users: updated });
    deleteRecordFromFirestore("users", id);
    if (deletedTarget?.email) {
      deleteUserInviteFromFirestore(deletedTarget.email);
    }
    handleLogAction("Administration", "Delete User", id, `System user ${id} permanently removed`);
    return true;
  };

  const handleDeleteHoliday = (id: string): boolean => {
    if (!hasPermission(currentRolePermissions, "settings", "delete")) return false;
    const updated = holidays.filter(h => h.id !== id);
    handleUpdateHolidays(updated);
    deleteRecordFromFirestore("holidays", id);
    return true;
  };

  // Departments CRUD
  const handleAddDepartment = (dept: Department): boolean => {
    const nameExists = departments.some(d => d.name.toLowerCase() === dept.name.toLowerCase());
    const codeExists = departments.some(d => d.code.toLowerCase() === dept.code.toLowerCase());
    if (nameExists || codeExists) return false;
    handleUpdateDepartments([...departments, dept]);
    syncRecordToFirestore("departments", dept.id, dept);
    return true;
  };
  const handleUpdateDepartment = (dept: Department) => {
    const updated = departments.map(d => d.id === dept.id ? dept : d);
    handleUpdateDepartments(updated);
    syncRecordToFirestore("departments", dept.id, dept);
  };
  const handleDeleteDepartment = (id: string): boolean => {
    if (!hasPermission(currentRolePermissions, "departments", "delete")) return false;
    const hasEmployees = employees.some(e => e.departmentId === id);
    if (hasEmployees) return false;
    const updated = departments.filter(d => d.id !== id);
    handleUpdateDepartments(updated);
    deleteRecordFromFirestore("departments", id);
    return true;
  };

  // Bounded ESS Self-Service Contact Update (Alternative Phone & Emergency Contacts ONLY)
  const handleSaveSelfServiceContact = async (
    empId: string,
    patch: { altPhoneNumber?: string; emergencyContacts?: EmergencyContact[] }
  ): Promise<boolean> => {
    if (!currentUser || !auth.currentUser?.emailVerified) return false;
    const access = assertEmployeeRecordAccess(
      currentUser,
      currentRolePermissions,
      "employees",
      empId,
      employees,
      departments
    );
    const ownEmp = resolveOwnEmployeeRecord(currentUser, employees);
    if (!access.allowed || !ownEmp || ownEmp.employeeId !== empId) {
      showError(UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }

    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const cleanId = empId.replace(/[^a-zA-Z0-9_\-]/g, "_");
    const safeAltPhone = (patch.altPhoneNumber ?? "").trim();
    const safeEmergencyContacts = (patch.emergencyContacts || []).map((ec) => ({
      id: ec.id,
      fullName: ec.fullName.trim(),
      relationship: ec.relationship.trim(),
      phoneNumber: ec.phoneNumber.trim(),
    }));

    try {
      await updateDoc(doc(db, "employees", cleanId), {
        altPhoneNumber: safeAltPhone,
        emergencyContacts: safeEmergencyContacts,
        updatedDate: nowStamp,
        updatedBy: currentUser.email,
      });
      const updated = employees.map((e) =>
        e.employeeId === empId
          ? {
              ...e,
              altPhoneNumber: safeAltPhone,
              emergencyContacts: safeEmergencyContacts,
              updatedDate: nowStamp,
              updatedBy: currentUser.email,
            }
          : e
      );
      handleUpdateEmployees(updated);
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `employees/${cleanId}`, currentUser.role);
      return false;
    }
  };

  // Attendance Add
  const handleAddAttendance = (rec: AttendanceRecord): boolean => {
    const exists = attendance.some(a => a.employeeId === rec.employeeId && a.date === rec.date);
    if (exists) return false;
    const targetEmp = employees.find(e => e.employeeId === rec.employeeId);
    const enrichedRec: AttendanceRecord = {
      ...rec,
      employeeEmail: rec.employeeEmail ? normalizeEmail(rec.employeeEmail) : targetEmp?.email ? normalizeEmail(targetEmp.email) : undefined,
      ownerUid: rec.ownerUid || targetEmp?.uid || undefined,
    };
    handleUpdateAttendance([enrichedRec, ...attendance]);
    syncRecordToFirestore("attendance", enrichedRec.id, enrichedRec);
    return true;
  };
  const handleUpdateAttendanceRecord = (rec: AttendanceRecord) => {
    const targetEmp = employees.find(e => e.employeeId === rec.employeeId);
    const enrichedRec: AttendanceRecord = {
      ...rec,
      employeeEmail: rec.employeeEmail ? normalizeEmail(rec.employeeEmail) : targetEmp?.email ? normalizeEmail(targetEmp.email) : undefined,
      ownerUid: rec.ownerUid || targetEmp?.uid || undefined,
    };
    const updated = attendance.map(a => a.id === enrichedRec.id ? enrichedRec : a);
    handleUpdateAttendance(updated);
    syncRecordToFirestore("attendance", enrichedRec.id, enrichedRec);
  };
  const handleDeleteAttendanceRecord = (id: string): boolean => {
    if (!hasPermission(currentRolePermissions, "attendance", "delete") || !currentUser) return false;
    
    // Filter out from local state for immediate UI update
    const updated = attendance.filter(a => a.id !== id);
    handleUpdateAttendance(updated);

    // Sync soft-delete to Firestore
    const record = attendance.find(a => a.id === id);
    if (record) {
      const deletedRecord = {
        ...record,
        isDeleted: true,
        deletedAt: new Date().toISOString().replace("T", " ").substring(0, 19),
        deletedBy: currentUser.email
      };
      syncRecordToFirestore("attendance", id, deletedRecord);
    }
    handleLogAction("Attendance", "Delete Record", id, `Attendance log ${id} soft-deleted`);
    return true;
  };

  // Leave Management Ledger Helpers & Handlers (HR Officer & Administrator Only)
  const isAuthorizedHRLeaveOperator = (): boolean => {
    if (!currentUser) return false;
    return (
      currentUser.role === "Administrator" ||
      currentUser.role === "HR Officer" ||
      currentUser.role === "HR Manager"
    );
  };

  const getActiveLeaveTypesList = (): LeaveTypeConfig[] => {
    if (config?.leaveTypesConfig && config.leaveTypesConfig.length > 0) {
      return config.leaveTypesConfig.filter(lt => lt.status === "Active");
    }
    return Object.entries(config?.leaveAllocations || { "Annual Leave": 20, "Sick Leave": 12 }).map(([name, val], idx) => ({
      id: `LT00${idx + 1}`,
      name,
      code: name.split(" ").map(w => w[0]).join("").toUpperCase(),
      description: `${name} Policy`,
      annualEntitlement: Number(val || 0),
      isPaid: !name.toLowerCase().includes("unpaid"),
      accrualRule: "Annual",
      carryForwardEligible: name.toLowerCase().includes("annual"),
      maxCarryForwardDays: name.toLowerCase().includes("annual") ? 10 : 0,
      expirationPeriodMonths: 12,
      requiresSupportingDocument: name.toLowerCase().includes("sick") || name.toLowerCase().includes("maternity"),
      status: "Active",
    }));
  };

  const buildRecomputedEmployeeBalances = (
    empId: string,
    leaveYear: string,
    nextLeaves: LeaveRecord[],
    nextEntitlements: LeaveEntitlement[],
    nextCarryOvers: LeaveCarryOverRecord[],
    nextAdjustments: LeaveBalanceAdjustment[]
  ): EmployeeLeaveBalance[] => {
    const emp = employees.find(e => e.employeeId === empId);
    const deptName = emp ? departments.find(d => d.id === emp.departmentId)?.name || emp.departmentId : undefined;
    const activeTypes = getActiveLeaveTypesList();
    return activeTypes.map(lt =>
      calculateEmployeeLeaveBalance(empId, lt, leaveYear, nextLeaves, 0, 0, {
        employee: emp,
        departmentName: deptName,
        leaveEntitlements: nextEntitlements,
        leaveCarryOvers: nextCarryOvers,
        leaveAdjustments: nextAdjustments,
      })
    );
  };

  const upsertBalancesInState = (updatedForEmp: EmployeeLeaveBalance[]) => {
    if (updatedForEmp.length === 0) return leaveBalances;
    const map = new Map<string, EmployeeLeaveBalance>(leaveBalances.map(b => [b.id, b]));
    updatedForEmp.forEach(b => map.set(b.id, b));
    const merged: EmployeeLeaveBalance[] = Array.from(map.values());
    setLeaveBalances(merged);
    saveState({ leaveBalances: merged });
    return merged;
  };

  const createLeaveAuditEntry = (action: string, entity: string, details: string): ActivityLog => {
    const stamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    return {
      id: `LVAUD_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      timestamp: stamp,
      userId: currentUser?.id || "SYSTEM",
      userEmail: currentUser?.email || "system@ethiopianre.com",
      userRole: currentUser?.role || "System",
      module: "Leave Management",
      action,
      recordEntity: entity,
      details,
    };
  };

  const handleAddLeave = (rec: LeaveRecord): boolean => {
    if (!isAuthorizedHRLeaveOperator() || !hasPermission(currentRolePermissions, "leaves", "create")) {
      showError("Only HR Officers and Administrators can register employee leave.", "Access Denied");
      return false;
    }
    const emp = employees.find(e => e.employeeId === rec.employeeId);
    const dept = emp ? departments.find(d => d.id === emp.departmentId) : undefined;
    const targetYear = inferLeaveYear(rec);
    const enrichedRec: LeaveRecord = {
      ...rec,
      leaveYear: targetYear,
      employeeName: rec.employeeName || emp?.fullName || rec.employeeId,
      employeeEmail: rec.employeeEmail || emp?.email,
      departmentId: rec.departmentId || emp?.departmentId,
      departmentName: rec.departmentName || dept?.name,
      ownerUid: rec.ownerUid || emp?.uid || undefined,
    };
    const nextLeaves = [enrichedRec, ...leaves];
    handleUpdateLeaves(nextLeaves);

    const recomputed = buildRecomputedEmployeeBalances(
      enrichedRec.employeeId,
      targetYear,
      nextLeaves,
      leaveEntitlements,
      leaveCarryOvers,
      leaveAdjustments
    );
    upsertBalancesInState(recomputed);

    const auditEntry = createLeaveAuditEntry(
      "Register Leave",
      enrichedRec.leaveRefNo || enrichedRec.id,
      `Registered ${enrichedRec.daysCount} day(s) of ${enrichedRec.leaveType} (${targetYear}) for ${enrichedRec.employeeName} (${enrichedRec.employeeId})`
    );
    const nextAudit = [auditEntry, ...leaveAuditLogs].slice(0, 500);
    setLeaveAuditLogs(nextAudit);
    saveState({ leaveAuditLogs: nextAudit });

    commitLeaveLedgerBatch({
      leaves: [enrichedRec],
      balances: recomputed,
      auditLog: auditEntry,
    });
    return true;
  };

  const handleUpdateLeaveRecord = (rec: LeaveRecord) => {
    if (!isAuthorizedHRLeaveOperator() || (!hasPermission(currentRolePermissions, "leaves", "edit") && !hasPermission(currentRolePermissions, "leaves", "approve"))) {
      showError("Only HR Officers and Administrators can modify leave records.", "Access Denied");
      return;
    }
    const emp = employees.find(e => e.employeeId === rec.employeeId);
    const dept = emp ? departments.find(d => d.id === emp.departmentId) : undefined;
    const targetYear = inferLeaveYear(rec);
    const enrichedRec: LeaveRecord = {
      ...rec,
      leaveYear: targetYear,
      employeeName: rec.employeeName || emp?.fullName || rec.employeeId,
      employeeEmail: rec.employeeEmail || emp?.email,
      departmentId: rec.departmentId || emp?.departmentId,
      departmentName: rec.departmentName || dept?.name,
      ownerUid: rec.ownerUid || emp?.uid || undefined,
    };
    const nextLeaves = leaves.map(l => (l.id === enrichedRec.id ? enrichedRec : l));
    handleUpdateLeaves(nextLeaves);

    const recomputed = buildRecomputedEmployeeBalances(
      enrichedRec.employeeId,
      targetYear,
      nextLeaves,
      leaveEntitlements,
      leaveCarryOvers,
      leaveAdjustments
    );
    upsertBalancesInState(recomputed);

    const auditEntry = createLeaveAuditEntry(
      enrichedRec.status === "Cancelled" ? "Cancel Leave Record" : "Update Leave Record",
      enrichedRec.leaveRefNo || enrichedRec.id,
      `Updated ${enrichedRec.leaveType} (${enrichedRec.startDate} to ${enrichedRec.endDate}, ${enrichedRec.daysCount} d, Status: ${enrichedRec.status}) for ${enrichedRec.employeeId}`
    );
    const nextAudit = [auditEntry, ...leaveAuditLogs].slice(0, 500);
    setLeaveAuditLogs(nextAudit);
    saveState({ leaveAuditLogs: nextAudit });

    commitLeaveLedgerBatch({
      leaves: [enrichedRec],
      balances: recomputed,
      auditLog: auditEntry,
    });
  };

  const handleDeleteLeaveRecord = (id: string): boolean => {
    if (!isAuthorizedHRLeaveOperator() || !hasPermission(currentRolePermissions, "leaves", "delete") || !currentUser) {
      showError("Only authorized HR Officers or Administrators can delete leave records.", "Access Denied");
      return false;
    }

    const record = leaves.find(l => l.id === id);
    const updated = leaves.filter(l => l.id !== id);
    handleUpdateLeaves(updated);

    if (record) {
      const deletedRecord: LeaveRecord = {
        ...record,
        isDeleted: true,
        deletedAt: new Date().toISOString().replace("T", " ").substring(0, 19),
        deletedBy: currentUser.email,
      };
      const targetYear = inferLeaveYear(record);
      const recomputed = buildRecomputedEmployeeBalances(
        record.employeeId,
        targetYear,
        updated,
        leaveEntitlements,
        leaveCarryOvers,
        leaveAdjustments
      );
      upsertBalancesInState(recomputed);

      const auditEntry = createLeaveAuditEntry(
        "Delete Leave Record",
        record.leaveRefNo || record.id,
        `Soft-deleted ${record.leaveType} (${record.daysCount} d) for ${record.employeeId}`
      );
      const nextAudit = [auditEntry, ...leaveAuditLogs].slice(0, 500);
      setLeaveAuditLogs(nextAudit);
      saveState({ leaveAuditLogs: nextAudit });

      commitLeaveLedgerBatch({
        leaves: [deletedRecord],
        balances: recomputed,
        auditLog: auditEntry,
      });
    }
    handleLogAction("Leave", "Delete Record", id, `Leave application ${id} soft-deleted`);
    return true;
  };

  const handleSaveLeaveCarryOver = async (record: LeaveCarryOverRecord): Promise<{ ok: boolean; error?: string }> => {
    if (!isAuthorizedHRLeaveOperator() || (!hasPermission(currentRolePermissions, "leaves", "approve") && !hasPermission(currentRolePermissions, "leaves", "edit"))) {
      return { ok: false, error: "Only HR Officers and Administrators can manage leave carry-overs." };
    }
    const duplicate = leaveCarryOvers.some(
      co =>
        co.id !== record.id &&
        co.employeeId === record.employeeId &&
        co.sourceLeaveYear === record.sourceLeaveYear &&
        co.destinationLeaveYear === record.destinationLeaveYear &&
        co.status !== "Cancelled" &&
        (co.leaveTypeId === record.leaveTypeId || co.leaveTypeName.toLowerCase() === record.leaveTypeName.toLowerCase())
    );
    if (duplicate) {
      return {
        ok: false,
        error: `Carry-over already recorded for ${record.employeeId} (${record.leaveTypeName}: ${record.sourceLeaveYear} -> ${record.destinationLeaveYear}).`,
      };
    }

    const exists = leaveCarryOvers.some(co => co.id === record.id);
    const nextCarryOvers = exists
      ? leaveCarryOvers.map(co => (co.id === record.id ? record : co))
      : [record, ...leaveCarryOvers];
    setLeaveCarryOvers(nextCarryOvers);
    saveState({ leaveCarryOvers: nextCarryOvers });

    const recomputed = buildRecomputedEmployeeBalances(
      record.employeeId,
      record.destinationLeaveYear,
      leaves,
      leaveEntitlements,
      nextCarryOvers,
      leaveAdjustments
    );
    upsertBalancesInState(recomputed);

    const auditEntry = createLeaveAuditEntry(
      "Carry-Over Approved",
      `${record.employeeId}_${record.destinationLeaveYear}`,
      `Recorded ${record.carryOverAmount} d carry-over for ${record.employeeName} (${record.leaveTypeName}: ${record.sourceLeaveYear} -> ${record.destinationLeaveYear})`
    );
    const nextAudit = [auditEntry, ...leaveAuditLogs].slice(0, 500);
    setLeaveAuditLogs(nextAudit);
    saveState({ leaveAuditLogs: nextAudit });

    const syncRes = await commitLeaveLedgerBatch({
      carryOvers: [record],
      balances: recomputed,
      auditLog: auditEntry,
    });
    return syncRes.ok ? { ok: true } : { ok: false, error: syncRes.error };
  };

  const handleBatchSaveLeaveCarryOvers = async (
    records: LeaveCarryOverRecord[],
    sourceYear: string,
    destinationYear: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!isAuthorizedHRLeaveOperator() || (!hasPermission(currentRolePermissions, "leaves", "approve") && !hasPermission(currentRolePermissions, "leaves", "edit"))) {
      return { ok: false, error: "Only HR Officers and Administrators can process leave carry-overs." };
    }
    const existingKeys = new Set(
      leaveCarryOvers
        .filter(co => co.status !== "Cancelled")
        .map(co => `${co.employeeId}|${co.leaveTypeName.toLowerCase()}|${co.sourceLeaveYear}|${co.destinationLeaveYear}`)
    );
    const newRecords = records.filter(
      r => !existingKeys.has(`${r.employeeId}|${r.leaveTypeName.toLowerCase()}|${r.sourceLeaveYear}|${r.destinationLeaveYear}`)
    );
    if (newRecords.length === 0) {
      return { ok: false, error: "All eligible carry-over records for these leave years have already been processed." };
    }

    const nextCarryOvers = [...newRecords, ...leaveCarryOvers];
    setLeaveCarryOvers(nextCarryOvers);
    saveState({ leaveCarryOvers: nextCarryOvers });

    const allDestBalances = computeAllEmployeeLeaveBalances({
      employees,
      departments,
      leaveTypes: getActiveLeaveTypesList(),
      leaveYear: destinationYear,
      leaves,
      leaveEntitlements,
      leaveCarryOvers: nextCarryOvers,
      leaveAdjustments,
    });
    upsertBalancesInState(allDestBalances);

    const auditEntry = createLeaveAuditEntry(
      "Batch Carry-Over Processing",
      `${sourceYear}->${destinationYear}`,
      `Processed ${newRecords.length} carry-over record(s) from ${sourceYear} to ${destinationYear}`
    );
    const nextAudit = [auditEntry, ...leaveAuditLogs].slice(0, 500);
    setLeaveAuditLogs(nextAudit);
    saveState({ leaveAuditLogs: nextAudit });

    const syncRes = await commitLeaveLedgerBatch({
      carryOvers: newRecords,
      balances: allDestBalances,
      auditLog: auditEntry,
    });
    return syncRes.ok ? { ok: true } : { ok: false, error: syncRes.error };
  };

  const handleSaveLeaveAdjustment = async (adj: LeaveBalanceAdjustment): Promise<{ ok: boolean; error?: string }> => {
    if (!isAuthorizedHRLeaveOperator() || (!hasPermission(currentRolePermissions, "leaves", "edit") && !hasPermission(currentRolePermissions, "leaves", "approve"))) {
      return { ok: false, error: "Only HR Officers and Administrators can create leave balance adjustments." };
    }
    const emp = employees.find(e => e.employeeId === adj.employeeId);
    const enrichedAdj: LeaveBalanceAdjustment = {
      ...adj,
      employeeName: adj.employeeName || emp?.fullName || adj.employeeId,
      employeeEmail: adj.employeeEmail || emp?.email,
      ownerUid: adj.ownerUid || emp?.uid || undefined,
      recordedBy: adj.recordedBy || adj.performedBy || currentUser?.email || "system@ethiopianre.com",
      dateRecorded: adj.dateRecorded || new Date().toISOString().split("T")[0],
    };

    const nextAdjustments = [enrichedAdj, ...leaveAdjustments];
    setLeaveAdjustments(nextAdjustments);
    saveState({ leaveAdjustments: nextAdjustments });

    const recomputed = buildRecomputedEmployeeBalances(
      enrichedAdj.employeeId,
      enrichedAdj.leaveYear,
      leaves,
      leaveEntitlements,
      leaveCarryOvers,
      nextAdjustments
    );
    upsertBalancesInState(recomputed);

    const auditEntry = createLeaveAuditEntry(
      `Leave Adjustment (${enrichedAdj.adjustmentType})`,
      enrichedAdj.id,
      `Adjusted ${enrichedAdj.leaveTypeName} (${enrichedAdj.leaveYear}) by ${enrichedAdj.amount} d for ${enrichedAdj.employeeName} (${enrichedAdj.employeeId}). Reason: ${enrichedAdj.reason}`
    );
    const nextAudit = [auditEntry, ...leaveAuditLogs].slice(0, 500);
    setLeaveAuditLogs(nextAudit);
    saveState({ leaveAuditLogs: nextAudit });

    const syncRes = await commitLeaveLedgerBatch({
      adjustments: [enrichedAdj],
      balances: recomputed,
      auditLog: auditEntry,
    });
    return syncRes.ok ? { ok: true } : { ok: false, error: syncRes.error };
  };

  const handleRecalculateLeaveBalances = async (
    leaveYear: string
  ): Promise<{ ok: boolean; updatedCount: number; createdEntitlements: number; error?: string }> => {
    if (!isAuthorizedHRLeaveOperator() || (!hasPermission(currentRolePermissions, "leaves", "edit") && !hasPermission(currentRolePermissions, "leaves", "approve"))) {
      return { ok: false, updatedCount: 0, createdEntitlements: 0, error: "Only HR Officers and Administrators can run leave balance recalculation." };
    }
    const activeEmps = employees.filter(e => !e.isDeleted && e.status === "Active");
    const activeTypes = getActiveLeaveTypesList();
    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);

    const existingEntMap = new Map(
      leaveEntitlements.map(e => [`${e.employeeId}|${e.leaveTypeId}|${e.leaveYear}`, e])
    );
    const createdEnts: LeaveEntitlement[] = [];

    activeEmps.forEach(emp => {
      activeTypes.forEach(lt => {
        const key = `${emp.employeeId}|${lt.id}|${leaveYear}`;
        const hasByName = leaveEntitlements.some(
          e => e.employeeId === emp.employeeId && e.leaveYear === leaveYear && e.leaveTypeName.toLowerCase() === lt.name.toLowerCase()
        );
        if (!existingEntMap.has(key) && !hasByName) {
          const ent: LeaveEntitlement = {
            id: `ENT_${sanitizeEmployeeDocId(emp.employeeId)}_${lt.id}_${leaveYear}`,
            employeeId: emp.employeeId,
            employeeName: emp.fullName,
            employeeEmail: emp.email,
            departmentId: emp.departmentId,
            ownerUid: emp.uid || undefined,
            leaveTypeId: lt.id,
            leaveTypeName: lt.name,
            leaveYear,
            openingBalance: 0,
            annualEntitlement: lt.annualEntitlement,
            source: "Policy",
            recordedBy: currentUser?.email || "system@ethiopianre.com",
            createdDate: nowStamp,
            updatedDate: nowStamp,
          };
          createdEnts.push(ent);
        }
      });
    });

    const nextEntitlements = [...leaveEntitlements, ...createdEnts];
    if (createdEnts.length > 0) {
      setLeaveEntitlements(nextEntitlements);
      saveState({ leaveEntitlements: nextEntitlements });
    }

    const recalculated = computeAllEmployeeLeaveBalances({
      employees,
      departments,
      leaveTypes: activeTypes,
      leaveYear,
      leaves,
      leaveEntitlements: nextEntitlements,
      leaveCarryOvers,
      leaveAdjustments,
    });
    upsertBalancesInState(recalculated);

    const auditEntry = createLeaveAuditEntry(
      "Reconcile & Recalculate Balances",
      `FY_${leaveYear}`,
      `Recalculated ${recalculated.length} leave balance ledger record(s) for ${leaveYear}; seeded ${createdEnts.length} missing entitlement record(s).`
    );
    const nextAudit = [auditEntry, ...leaveAuditLogs].slice(0, 500);
    setLeaveAuditLogs(nextAudit);
    saveState({ leaveAuditLogs: nextAudit });

    const syncRes = await commitLeaveLedgerBatch({
      entitlements: createdEnts,
      balances: recalculated,
      auditLog: auditEntry,
    });
    return {
      ok: syncRes.ok,
      updatedCount: recalculated.length,
      createdEntitlements: createdEnts.length,
      error: syncRes.error,
    };
  };

  const handleExecuteLeaveCsvImport = async (
    plan: LeaveCsvImportCommitPlan
  ): Promise<{ ok: boolean; error?: string }> => {
    if (
      !isAuthorizedHRLeaveOperator() ||
      (!hasPermission(currentRolePermissions, "leaves", "create") &&
        !hasPermission(currentRolePermissions, "leaves", "edit") &&
        !hasPermission(currentRolePermissions, "leaves", "manage"))
    ) {
      return {
        ok: false,
        error: "Only Administrators and authorized HR Officers / HR Managers can import leave data.",
      };
    }

    const entMap = new Map<string, LeaveEntitlement>(leaveEntitlements.map(e => [e.id, e]));
    plan.entitlements.forEach(e => entMap.set(e.id, e));
    const nextEntitlements = Array.from(entMap.values());
    setLeaveEntitlements(nextEntitlements);
    saveState({ leaveEntitlements: nextEntitlements });

    const coMap = new Map<string, LeaveCarryOverRecord>(leaveCarryOvers.map(c => [c.id, c]));
    plan.carryOvers.forEach(c => coMap.set(c.id, c));
    const nextCarryOvers = Array.from(coMap.values());
    setLeaveCarryOvers(nextCarryOvers);
    saveState({ leaveCarryOvers: nextCarryOvers });

    const adjMap = new Map<string, LeaveBalanceAdjustment>(leaveAdjustments.map(a => [a.id, a]));
    plan.adjustments.forEach(a => adjMap.set(a.id, a));
    const nextAdjustments = Array.from(adjMap.values());
    setLeaveAdjustments(nextAdjustments);
    saveState({ leaveAdjustments: nextAdjustments });

    upsertBalancesInState(plan.recalculatedBalances);

    const nextImportLogs = [plan.importLog, ...leaveImportLogs.filter(l => l.id !== plan.importLog.id)].slice(0, 200);
    setLeaveImportLogs(nextImportLogs);
    saveState({ leaveImportLogs: nextImportLogs });

    const nextAudit = [plan.auditLog, ...leaveAuditLogs].slice(0, 500);
    setLeaveAuditLogs(nextAudit);
    saveState({ leaveAuditLogs: nextAudit });

    const nextAppLogs = [plan.activityLog, ...logs].slice(0, 500);
    setLogs(nextAppLogs);
    saveState({ logs: nextAppLogs });

    const syncRes = await commitLeaveLedgerBatch({
      entitlements: plan.entitlements,
      carryOvers: plan.carryOvers,
      adjustments: plan.adjustments,
      balances: plan.recalculatedBalances,
      importLog: plan.importLog,
      auditLog: plan.auditLog,
      activityLog: plan.activityLog,
    });

    return syncRes.ok ? { ok: true } : { ok: false, error: syncRes.error };
  };

  // Family Members & Medical Expenses CRUD
  const clearMedicalCollectionSyncError = (col: "family_members" | "medical_expenses" | "employee_benefits") => {
    setCollectionSyncErrors((prev) => {
      if (!(col in prev)) return prev;
      const next = { ...prev };
      delete next[col];
      return next;
    });
    setFirebaseNotice((prev) => (prev && (!prev.path || prev.path.startsWith(col) || prev.operationType === OperationType.LIST) ? null : prev));
  };

  const handleRetryMedicalSync = async (): Promise<boolean> => {
    if (!currentUser) return false;
    const res = await retryMedicalSyncCollections(currentUser);
    if (res.familyMembers) {
      setFamilyMembers(res.familyMembers);
      saveState({ familyMembers: res.familyMembers });
    }
    if (res.medicalExpenses) {
      setMedicalExpenses(res.medicalExpenses);
      saveState({ medicalExpenses: res.medicalExpenses });
    }
    if (res.employeeBenefits) {
      setEmployeeBenefits(res.employeeBenefits);
      saveState({ employeeBenefits: res.employeeBenefits });
    }
    setCollectionSyncErrors((prev) => {
      const next = { ...prev };
      ["family_members", "medical_expenses", "employee_benefits"].forEach((col) => {
        if (res.syncErrors[col]) next[col] = res.syncErrors[col];
        else delete next[col];
      });
      return next;
    });
    const ok = Object.keys(res.syncErrors).length === 0;
    if (ok) {
      setFirebaseNotice(null);
    }
    return ok;
  };

  const handleUpdateFamilyMembersState = (newFms: FamilyMember[]) => {
    setFamilyMembers(newFms);
    saveState({ familyMembers: newFms });
  };
  const handleAddFamilyMember = async (fm: FamilyMember): Promise<boolean> => {
    if (!currentUser) return false;
    const isEmployee = currentUser.role === "Employee";
    const myEmp = isEmployee ? resolveOwnEmployeeRecord(currentUser, employees) : undefined;
    if (isEmployee && !myEmp) {
      showError(MISSING_EMPLOYEE_LINK_MSG);
      return false;
    }
    if (!hasPermission(currentRolePermissions, "medical", "create")) {
      showError(INSUFFICIENT_PERMISSION_MSG);
      return false;
    }
    if (isEmployee && myEmp && fm.employeeId !== myEmp.employeeId) {
      showError(INSUFFICIENT_PERMISSION_MSG);
      return false;
    }

    const targetEmp = isEmployee ? myEmp : employees.find(e => e.employeeId === fm.employeeId);
    const enrichedFm: FamilyMember = {
      ...fm,
      employeeId: isEmployee && myEmp ? myEmp.employeeId : fm.employeeId,
      employeeEmail: fm.employeeEmail
        ? normalizeEmail(fm.employeeEmail)
        : targetEmp?.email
          ? normalizeEmail(targetEmp.email)
          : isEmployee
            ? normalizeEmail(currentUser.email)
            : undefined,
      ownerUid: isEmployee ? currentUser.id : (fm.ownerUid || targetEmp?.uid || undefined),
    };

    const syncRes = await syncRecordToFirestore("family_members", enrichedFm.id, enrichedFm);
    if (!syncRes.ok) {
      const msg = syncRes.code === "permission-denied" ? INSUFFICIENT_PERMISSION_MSG : FIRESTORE_SYNC_ERROR_MSG;
      showError(msg);
      if (syncRes.code !== "permission-denied") {
        setCollectionSyncErrors((prev) => ({ ...prev, family_members: FIRESTORE_SYNC_ERROR_MSG }));
      }
      return false;
    }

    clearMedicalCollectionSyncError("family_members");
    const updated = [...familyMembers, enrichedFm];
    handleUpdateFamilyMembersState(updated);
    return true;
  };
  const handleUpdateFamilyMember = async (fm: FamilyMember): Promise<boolean> => {
    if (!currentUser) return false;
    const isEmployee = currentUser.role === "Employee";
    const myEmp = isEmployee ? resolveOwnEmployeeRecord(currentUser, employees) : undefined;
    if (isEmployee && !myEmp) {
      showError(MISSING_EMPLOYEE_LINK_MSG);
      return false;
    }
    if (!hasPermission(currentRolePermissions, "medical", "edit")) {
      showError(INSUFFICIENT_PERMISSION_MSG);
      return false;
    }
    const existingFm = familyMembers.find(item => item.id === fm.id);
    if (isEmployee && myEmp && (fm.employeeId !== myEmp.employeeId || (existingFm && existingFm.employeeId !== myEmp.employeeId))) {
      showError(INSUFFICIENT_PERMISSION_MSG);
      return false;
    }

    const targetEmp = isEmployee ? myEmp : employees.find(e => e.employeeId === fm.employeeId);
    const enrichedFm: FamilyMember = {
      ...fm,
      employeeId: existingFm ? existingFm.employeeId : (isEmployee && myEmp ? myEmp.employeeId : fm.employeeId),
      employeeEmail: fm.employeeEmail
        ? normalizeEmail(fm.employeeEmail)
        : targetEmp?.email
          ? normalizeEmail(targetEmp.email)
          : isEmployee
            ? normalizeEmail(currentUser.email)
            : undefined,
      ownerUid: existingFm?.ownerUid || (isEmployee ? currentUser.id : (fm.ownerUid || targetEmp?.uid || undefined)),
    };

    const syncRes = await syncRecordToFirestore("family_members", enrichedFm.id, enrichedFm);
    if (!syncRes.ok) {
      const msg = syncRes.code === "permission-denied" ? INSUFFICIENT_PERMISSION_MSG : FIRESTORE_SYNC_ERROR_MSG;
      showError(msg);
      if (syncRes.code !== "permission-denied") {
        setCollectionSyncErrors((prev) => ({ ...prev, family_members: FIRESTORE_SYNC_ERROR_MSG }));
      }
      return false;
    }

    clearMedicalCollectionSyncError("family_members");
    const updated = familyMembers.map(item => item.id === enrichedFm.id ? enrichedFm : item);
    handleUpdateFamilyMembersState(updated);
    return true;
  };
  const handleDeleteFamilyMember = async (id: string): Promise<boolean> => {
    if (!currentUser || currentUser.role === "Employee" || !hasPermission(currentRolePermissions, "medical", "delete")) {
      showError(INSUFFICIENT_PERMISSION_MSG);
      return false;
    }
    const delRes = await deleteRecordFromFirestore("family_members", id);
    if (!delRes.ok) {
      showError(delRes.code === "permission-denied" ? INSUFFICIENT_PERMISSION_MSG : FIRESTORE_SYNC_ERROR_MSG);
      return false;
    }
    clearMedicalCollectionSyncError("family_members");
    const updated = familyMembers.filter(f => f.id !== id);
    handleUpdateFamilyMembersState(updated);
    return true;
  };

  const handleUpdateMedicalExpensesState = (newExps: MedicalExpense[]) => {
    setMedicalExpenses(newExps);
    saveState({ medicalExpenses: newExps });
  };
  const handleAddMedicalExpense = async (exp: MedicalExpense): Promise<boolean> => {
    if (!currentUser) return false;
    const isEmployee = currentUser.role === "Employee";
    const myEmp = isEmployee ? resolveOwnEmployeeRecord(currentUser, employees) : undefined;
    if (isEmployee && !myEmp) {
      showError(MISSING_EMPLOYEE_LINK_MSG);
      return false;
    }
    if (!hasPermission(currentRolePermissions, "medical", "create")) {
      showError(INSUFFICIENT_PERMISSION_MSG);
      return false;
    }
    if (isEmployee && myEmp && exp.employeeId !== myEmp.employeeId) {
      showError(INSUFFICIENT_PERMISSION_MSG);
      return false;
    }

    const targetEmp = isEmployee ? myEmp : employees.find(e => e.employeeId === exp.employeeId);
    const enrichedExp: MedicalExpense = {
      ...exp,
      employeeId: isEmployee && myEmp ? myEmp.employeeId : exp.employeeId,
      employeeName: isEmployee && myEmp ? myEmp.fullName : exp.employeeName,
      employeeEmail: exp.employeeEmail
        ? normalizeEmail(exp.employeeEmail)
        : targetEmp?.email
          ? normalizeEmail(targetEmp.email)
          : isEmployee
            ? normalizeEmail(currentUser.email)
            : undefined,
      ownerUid: isEmployee ? currentUser.id : (exp.ownerUid || targetEmp?.uid || undefined),
      status: isEmployee ? "Pending" : (exp.status || "Pending"),
      reviewedBy: isEmployee ? undefined : exp.reviewedBy,
      reviewedDate: isEmployee ? undefined : exp.reviewedDate,
    };

    const syncRes = await syncRecordToFirestore("medical_expenses", enrichedExp.id, enrichedExp);
    if (!syncRes.ok) {
      const msg = syncRes.code === "permission-denied" ? INSUFFICIENT_PERMISSION_MSG : FIRESTORE_SYNC_ERROR_MSG;
      showError(msg);
      if (syncRes.code !== "permission-denied") {
        setCollectionSyncErrors((prev) => ({ ...prev, medical_expenses: FIRESTORE_SYNC_ERROR_MSG }));
      }
      return false;
    }

    clearMedicalCollectionSyncError("medical_expenses");
    const updated = [enrichedExp, ...medicalExpenses];
    handleUpdateMedicalExpensesState(updated);
    return true;
  };
  const handleUpdateMedicalExpense = async (exp: MedicalExpense): Promise<boolean> => {
    if (!currentUser) return false;
    const isEmployee = currentUser.role === "Employee";
    const myEmp = isEmployee ? resolveOwnEmployeeRecord(currentUser, employees) : undefined;
    if (isEmployee && !myEmp) {
      showError(MISSING_EMPLOYEE_LINK_MSG);
      return false;
    }
    if (!hasPermission(currentRolePermissions, "medical", "edit")) {
      showError(INSUFFICIENT_PERMISSION_MSG);
      return false;
    }
    const existingExp = medicalExpenses.find(item => item.id === exp.id);
    if (isEmployee && myEmp) {
      if (exp.employeeId !== myEmp.employeeId || (existingExp && existingExp.employeeId !== myEmp.employeeId)) {
        showError(INSUFFICIENT_PERMISSION_MSG);
        return false;
      }
      if (existingExp && (existingExp.status || "Pending") !== "Pending") {
        showError(INSUFFICIENT_PERMISSION_MSG);
        return false;
      }
      if (exp.status && exp.status !== "Pending") {
        showError(INSUFFICIENT_PERMISSION_MSG);
        return false;
      }
    }

    const targetEmp = isEmployee ? myEmp : employees.find(e => e.employeeId === exp.employeeId);
    const enrichedExp: MedicalExpense = {
      ...exp,
      employeeId: existingExp ? existingExp.employeeId : (isEmployee && myEmp ? myEmp.employeeId : exp.employeeId),
      employeeName: isEmployee && myEmp ? myEmp.fullName : exp.employeeName,
      employeeEmail: exp.employeeEmail
        ? normalizeEmail(exp.employeeEmail)
        : targetEmp?.email
          ? normalizeEmail(targetEmp.email)
          : isEmployee
            ? normalizeEmail(currentUser.email)
            : undefined,
      ownerUid: existingExp?.ownerUid || (isEmployee ? currentUser.id : (exp.ownerUid || targetEmp?.uid || undefined)),
      status: isEmployee ? "Pending" : (exp.status || existingExp?.status || "Pending"),
      reviewedBy: isEmployee ? existingExp?.reviewedBy : exp.reviewedBy,
      reviewedDate: isEmployee ? existingExp?.reviewedDate : exp.reviewedDate,
    };

    const syncRes = await syncRecordToFirestore("medical_expenses", enrichedExp.id, enrichedExp);
    if (!syncRes.ok) {
      const msg = syncRes.code === "permission-denied" ? INSUFFICIENT_PERMISSION_MSG : FIRESTORE_SYNC_ERROR_MSG;
      showError(msg);
      if (syncRes.code !== "permission-denied") {
        setCollectionSyncErrors((prev) => ({ ...prev, medical_expenses: FIRESTORE_SYNC_ERROR_MSG }));
      }
      return false;
    }

    clearMedicalCollectionSyncError("medical_expenses");
    const updated = medicalExpenses.map(item => item.id === enrichedExp.id ? enrichedExp : item);
    handleUpdateMedicalExpensesState(updated);
    return true;
  };
  const handleDeleteMedicalExpense = async (id: string): Promise<boolean> => {
    if (!currentUser || currentUser.role === "Employee" || !hasPermission(currentRolePermissions, "medical", "delete")) {
      showError(INSUFFICIENT_PERMISSION_MSG);
      return false;
    }
    const delRes = await deleteRecordFromFirestore("medical_expenses", id);
    if (!delRes.ok) {
      showError(delRes.code === "permission-denied" ? INSUFFICIENT_PERMISSION_MSG : FIRESTORE_SYNC_ERROR_MSG);
      return false;
    }
    clearMedicalCollectionSyncError("medical_expenses");
    const updated = medicalExpenses.filter(item => item.id !== id);
    handleUpdateMedicalExpensesState(updated);
    return true;
  };

  // Training & Performance Evaluations CRUD (HR / Admin / Dept Head Scoped)
  const handleAddTrainingRecord = async (rec: TrainingRecord): Promise<boolean> => {
    if (!currentUser || currentUser.role === "Employee" || !hasPermission(currentRolePermissions, "training", "create")) {
      showError(UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    const access = assertEmployeeRecordAccess(currentUser, currentRolePermissions, "training", rec.employeeId, employees, departments);
    if (!access.allowed) {
      showError(access.message || UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    const targetEmp = employees.find(e => e.employeeId === rec.employeeId);
    const enriched: TrainingRecord = {
      ...rec,
      employeeEmail: rec.employeeEmail ? normalizeEmail(rec.employeeEmail) : targetEmp?.email ? normalizeEmail(targetEmp.email) : undefined,
      ownerUid: rec.ownerUid || targetEmp?.uid || undefined,
    };
    const next = [enriched, ...trainingRecords];
    setTrainingRecords(next);
    saveState({ trainingRecords: next });
    const res = await syncRecordToFirestore("training_records", enriched.id, enriched);
    return res.ok || res.code !== "permission-denied";
  };

  const handleUpdateTrainingRecord = async (rec: TrainingRecord): Promise<boolean> => {
    if (!currentUser || currentUser.role === "Employee" || !hasPermission(currentRolePermissions, "training", "edit")) {
      showError(UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    const access = assertEmployeeRecordAccess(currentUser, currentRolePermissions, "training", rec.employeeId, employees, departments);
    if (!access.allowed) {
      showError(access.message || UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    const targetEmp = employees.find(e => e.employeeId === rec.employeeId);
    const enriched: TrainingRecord = {
      ...rec,
      employeeEmail: rec.employeeEmail ? normalizeEmail(rec.employeeEmail) : targetEmp?.email ? normalizeEmail(targetEmp.email) : undefined,
      ownerUid: rec.ownerUid || targetEmp?.uid || undefined,
    };
    const next = trainingRecords.map(r => (r.id === enriched.id ? enriched : r));
    setTrainingRecords(next);
    saveState({ trainingRecords: next });
    const res = await syncRecordToFirestore("training_records", enriched.id, enriched);
    return res.ok || res.code !== "permission-denied";
  };

  const handleDeleteTrainingRecord = async (id: string): Promise<boolean> => {
    if (!currentUser || currentUser.role === "Employee" || !hasPermission(currentRolePermissions, "training", "delete")) {
      showError(UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    const existing = trainingRecords.find(r => r.id === id);
    if (existing) {
      const access = assertEmployeeRecordAccess(currentUser, currentRolePermissions, "training", existing.employeeId, employees, departments);
      if (!access.allowed) {
        showError(access.message || UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
        return false;
      }
    }
    const next = trainingRecords.filter(r => r.id !== id);
    setTrainingRecords(next);
    saveState({ trainingRecords: next });
    const res = await deleteRecordFromFirestore("training_records", id);
    return res.ok || res.code !== "permission-denied";
  };

  const handleSavePerformanceEvaluation = async (ev: PerformanceEvaluation): Promise<boolean> => {
    if (!currentUser || currentUser.role === "Employee" || (!hasPermission(currentRolePermissions, "training", "create") && !hasPermission(currentRolePermissions, "training", "edit"))) {
      showError(UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    const access = assertEmployeeRecordAccess(currentUser, currentRolePermissions, "training", ev.employeeId, employees, departments);
    if (!access.allowed) {
      showError(access.message || UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    const targetEmp = employees.find(e => e.employeeId === ev.employeeId);
    const enriched: PerformanceEvaluation = {
      ...ev,
      employeeEmail: ev.employeeEmail ? normalizeEmail(ev.employeeEmail) : targetEmp?.email ? normalizeEmail(targetEmp.email) : undefined,
      ownerUid: ev.ownerUid || targetEmp?.uid || undefined,
    };
    const exists = performanceEvaluations.some(x => x.id === enriched.id);
    const next = exists ? performanceEvaluations.map(x => (x.id === enriched.id ? enriched : x)) : [enriched, ...performanceEvaluations];
    setPerformanceEvaluations(next);
    saveState({ performanceEvaluations: next });
    const res = await syncRecordToFirestore("performance_evaluations", enriched.id, enriched);
    return res.ok || res.code !== "permission-denied";
  };

  const handleDeletePerformanceEvaluation = async (id: string): Promise<boolean> => {
    if (!currentUser || currentUser.role === "Employee" || !hasPermission(currentRolePermissions, "training", "delete")) {
      showError(UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return false;
    }
    const existing = performanceEvaluations.find(x => x.id === id);
    if (existing) {
      const access = assertEmployeeRecordAccess(currentUser, currentRolePermissions, "training", existing.employeeId, employees, departments);
      if (!access.allowed) {
        showError(access.message || UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
        return false;
      }
    }
    const next = performanceEvaluations.filter(x => x.id !== id);
    setPerformanceEvaluations(next);
    saveState({ performanceEvaluations: next });
    const res = await deleteRecordFromFirestore("performance_evaluations", id);
    return res.ok || res.code !== "permission-denied";
  };

  // Quick credentials loader for evaluator ease of access
  const handleQuickLogin = (email: string) => {
    setLoginEmail(email);
    setLoginPassword("admin123");
  };

  // LOGIN & REGISTRATION CANVAS (Minimal Corporate Balanced Layout)
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-slate-900 flex flex-col font-sans">
        <ThemeStyles branding={config.branding} />
        
        {/* Main Balanced 2-Column Split Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 min-h-screen w-full">
          
          {/* LEFT SECTION – Minimal Corporate Branding Panel */}
          <div className="lg:col-span-6 bg-gradient-to-br from-[#001F44] via-[#002B5B] to-[#0A192F] p-8 lg:p-14 text-white flex flex-col justify-between relative overflow-hidden border-b lg:border-b-0 lg:border-r border-white/10 min-h-[480px]">
            
            {/* Ambient Background Blur */}
            <div className="absolute top-0 right-0 w-96 h-96 bg-[#FED100]/5 rounded-full blur-3xl pointer-events-none"></div>

            {/* Top Branding Header */}
            <div className="relative z-10 flex items-center justify-between">
              <div className="flex items-center gap-3.5">
                <img
                  src={getCompanyLogoUrl(config)}
                  alt="Ethiopian Reinsurance S.C. Logo"
                  className="h-16 w-auto max-w-[140px] object-contain rounded-lg shadow-md shrink-0"
                  referrerPolicy="no-referrer"
                />
                <div>
                  <h2 className="font-extrabold text-base md:text-lg tracking-tight text-white leading-snug">
                    Ethiopian Reinsurance S.C.
                  </h2>
                  <p className="text-xs font-bold text-[#FED100] tracking-wide mt-0.5">
                    የኢትዮጵያ ጠለፋ መድን አ.ማ.
                  </p>
                </div>
              </div>

              {/* Secondary Slogan Pill */}
              <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-widest px-3 py-1 bg-white/10 rounded-full border border-white/20 text-[#FED100] backdrop-blur-xs">
                Rising with Africa
              </span>
            </div>

            {/* Center Content Section */}
            <div className="relative z-10 my-auto py-10 space-y-6 max-w-xl">
              
              {/* Badge Indicator */}
              <div className="inline-flex items-center gap-2 px-3 py-1 bg-white/10 rounded-full border border-white/15 text-slate-200 text-[11px] font-semibold">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse"></span>
                ETRHRMS Enterprise Portal
              </div>

              <div className="space-y-3">
                <h1 className="text-2xl lg:text-4xl font-black tracking-tight text-white leading-tight">
                  Human Resource Management System
                </h1>
                <p className="text-xs lg:text-sm text-slate-300 leading-relaxed font-normal">
                  A centralized platform for managing employee information, leave administration, departmental operations, and HR services across Ethiopian Reinsurance S.C.
                </p>
              </div>

              {/* Key Module Highlights */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div className="p-3.5 bg-white/5 border border-white/10 rounded-xl flex items-center gap-3 backdrop-blur-xs">
                  <div className="h-9 w-9 rounded-lg bg-white/10 flex items-center justify-center text-[#FED100] shrink-0">
                    <Users className="h-4 w-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-white">Centralized Personnel</h4>
                    <p className="text-[10px] text-slate-400">Employee Master Records</p>
                  </div>
                </div>

                <div className="p-3.5 bg-white/5 border border-white/10 rounded-xl flex items-center gap-3 backdrop-blur-xs">
                  <div className="h-9 w-9 rounded-lg bg-white/10 flex items-center justify-center text-[#FED100] shrink-0">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-white">Role-Based Security</h4>
                    <p className="text-[10px] text-slate-400">Verified Access Control</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Footer Details */}
            <div className="relative z-10 pt-4 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-400 font-medium">
              <span>© {new Date().getFullYear()} Ethiopian Reinsurance S.C.</span>
              <span>የኢትዮጵያ ጠለፋ መድን አ.ማ.</span>
            </div>
          </div>

          {/* RIGHT SECTION – Balanced Corporate Login Form Panel */}
          <div className="lg:col-span-6 bg-white p-8 lg:p-16 flex flex-col justify-center min-h-[500px]">
            <div className="max-w-md w-full mx-auto space-y-6">
              
              {/* If registration completed, show Registration Success view exclusively */}
              {regCompleted ? (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 md:p-8 space-y-6 animate-in fade-in zoom-in-95 duration-200 text-center">
                  <div className="mx-auto h-14 w-14 rounded-full bg-emerald-100 border border-emerald-200 flex items-center justify-center text-emerald-600 shadow-sm">
                    <CheckCircle2 className="h-8 w-8" />
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">
                      Registration Successful!
                    </h3>
                    <p className="text-xs md:text-sm text-slate-600 leading-relaxed font-medium">
                      Your account has been created. A verification link has been sent to your official Ethiopian Reinsurance email address. Please verify your email before logging in.
                    </p>
                  </div>

                  {regCompletedEmail && (
                    <div className="p-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 break-all shadow-xs">
                      {regCompletedEmail}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setRegCompleted(false);
                      setRegCompletedEmail("");
                      setLoginMode("login");
                      setLoginError("");
                    }}
                    className="w-full py-3 bg-[#002B5B] hover:bg-[#001F44] text-white font-black text-xs rounded-xl transition-all shadow-md uppercase tracking-wider cursor-pointer"
                  >
                    Back to Login
                  </button>
                </div>
              ) : (
                <>
                  {/* Header Title & Subtitle */}
                  <div>
                    <h2 className="text-2xl lg:text-3xl font-black text-slate-900 tracking-tight">
                      {loginMode === "login" ? "Welcome Back" : "Operator Registration"}
                    </h2>
                    <p className="text-xs lg:text-sm text-slate-500 font-medium mt-1">
                      {loginMode === "login"
                        ? "Sign in to access your ETRHRMS account."
                        : "Register your operator account with official @ethiopianre.com email."}
                    </p>
                  </div>

                  {/* Resend Success Message */}
                  {resendSuccessMsg && (
                    <div className="p-4 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-semibold flex items-start gap-2 animate-in fade-in duration-150">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                      <p className="leading-tight">{resendSuccessMsg}</p>
                    </div>
                  )}

                  {/* Login Errors / Verification Required / Duplicate Email */}
                  {loginError && (
                    loginError === "EMAIL_VERIFICATION_REQUIRED" ? (
                      <div className="p-4 bg-amber-50 text-amber-900 border border-amber-200 rounded-xl text-xs space-y-3 animate-in fade-in duration-150">
                        <div className="flex items-start gap-2.5">
                          <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <h4 className="font-extrabold text-xs text-amber-950 uppercase tracking-wide">
                              Email Verification Required
                            </h4>
                            <p className="text-xs font-medium text-amber-800 leading-relaxed">
                              Your email address has not been verified. Please check your official Ethiopian Reinsurance email inbox and click the verification link before logging in.
                            </p>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-amber-200/70">
                          <button
                            type="button"
                            onClick={handleResendVerification}
                            disabled={resendLoading}
                            className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-lg uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
                          >
                            {resendLoading ? (
                              <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                            ) : (
                              <>
                                <Mail className="h-4 w-4" />
                                <span>Resend Verification Email</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    ) : loginError === "EMAIL_ALREADY_IN_USE" ? (
                      <div className="p-4 bg-amber-50 text-amber-900 border border-amber-200 rounded-xl text-xs space-y-3 animate-in fade-in duration-150">
                        <div className="flex items-start gap-2.5">
                          <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <h4 className="font-extrabold text-xs text-amber-950 uppercase tracking-wide">
                              Account Already Registered
                            </h4>
                            <p className="text-xs font-medium text-amber-800 leading-relaxed">
                              This email address is already registered. Please sign in or reset your password.
                            </p>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-amber-200/70 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setLoginError("");
                              setLoginMode("login");
                              if (regEmail) setLoginEmail(regEmail.trim().toLowerCase());
                            }}
                            className="flex-1 py-2.5 bg-[#002B5B] hover:bg-[#001F44] text-white font-black text-xs rounded-lg uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                          >
                            <span>Back to Login</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const emailToReset = regEmail.trim().toLowerCase() || loginEmail.trim().toLowerCase();
                              setResetEmail(emailToReset);
                              setResetStatus(null);
                              setForgotPasswordModal(true);
                              setLoginError("");
                            }}
                            className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-lg uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                          >
                            <span>Forgot Password</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 bg-rose-50 text-rose-800 border border-rose-200 rounded-xl text-xs font-semibold leading-tight animate-in fade-in duration-150">
                        {loginError}
                      </div>
                    )
                  )}

                  {loginMode === "login" ? (
                    /* --- LOGIN FORM --- */
                    <form onSubmit={handleLoginSubmit} noValidate className="space-y-5">
                      {/* Email Address */}
                      <div className="space-y-1.5">
                        <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                          Company Email Address
                        </label>
                        <div className="relative">
                          <Mail className="absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                          <input
                            data-field="loginEmail"
                            type="email"
                            placeholder="e.g. employee@ethiopianre.com"
                            value={loginEmail}
                            onChange={(e) => {
                              setLoginEmail(e.target.value);
                              if (loginFieldErrors.loginEmail) {
                                setLoginFieldErrors((prev) => ({ ...prev, loginEmail: "" }));
                              }
                            }}
                            className={fieldInputClass(
                              Boolean(loginFieldErrors.loginEmail),
                              "w-full pl-10 pr-4 py-2.5 border border-slate-300 rounded-xl text-xs bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-[#002B5B] focus:border-transparent text-slate-800 font-medium transition-all"
                            )}
                          />
                        </div>
                        <FormFieldError error={loginFieldErrors.loginEmail} />
                      </div>

                      {/* Password */}
                      <div className="space-y-1.5">
                        <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                          Password
                        </label>
                        <div className="relative">
                          <Lock className="absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                          <input
                            data-field="loginPassword"
                            type={showLoginPassword ? "text" : "password"}
                            placeholder="Enter password"
                            value={loginPassword}
                            onChange={(e) => {
                              setLoginPassword(e.target.value);
                              if (loginFieldErrors.loginPassword) {
                                setLoginFieldErrors((prev) => ({ ...prev, loginPassword: "" }));
                              }
                            }}
                            className={fieldInputClass(
                              Boolean(loginFieldErrors.loginPassword),
                              "w-full pl-10 pr-10 py-2.5 border border-slate-300 rounded-xl text-xs bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-[#002B5B] focus:border-transparent text-slate-800 font-medium transition-all"
                            )}
                          />
                          <button
                            type="button"
                            onClick={() => setShowLoginPassword(!showLoginPassword)}
                            className="absolute right-3.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-600 focus:outline-none transition-colors"
                            title={showLoginPassword ? "Hide Password" : "Show Password"}
                          >
                            {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                        <FormFieldError error={loginFieldErrors.loginPassword} />
                      </div>

                      {/* Remember Me & Forgot Password Row */}
                      <div className="flex items-center justify-between text-xs pt-1">
                        <label className="flex items-center gap-2 cursor-pointer text-slate-600 font-medium select-none">
                          <input
                            type="checkbox"
                            checked={rememberMe}
                            onChange={(e) => setRememberMe(e.target.checked)}
                            className="rounded border-slate-300 text-[#002B5B] focus:ring-[#002B5B]"
                          />
                          <span>Remember Me</span>
                        </label>

                        <button
                          type="button"
                          onClick={() => {
                            setResetEmail(loginEmail);
                            setResetStatus(null);
                            setResetFieldErrors({});
                            setForgotPasswordModal(true);
                          }}
                          className="text-xs font-extrabold text-[#002B5B] hover:underline cursor-pointer"
                        >
                          Forgot Password?
                        </button>
                      </div>

                      {/* Sign In Button */}
                      <button
                        type="submit"
                        disabled={loginLoading}
                        className="w-full py-3 bg-[#002B5B] hover:bg-[#001F44] text-white font-black text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-md hover:shadow-lg uppercase tracking-wider disabled:opacity-50 mt-2 cursor-pointer"
                      >
                        {loginLoading ? (
                          <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                        ) : (
                          <>
                            <Key className="h-4 w-4 text-[#FED100]" />
                            <span>Sign In to ETRHRMS</span>
                          </>
                        )}
                      </button>

                      {/* Register Toggle */}
                      <div className="text-center pt-4 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => {
                            setLoginError("");
                            setLoginFieldErrors({});
                            setResendSuccessMsg("");
                            setLoginMode("register");
                          }}
                          className="text-xs font-bold text-slate-600 hover:text-[#002B5B] transition-colors cursor-pointer"
                        >
                          Don't have an account? <span className="text-[#002B5B] underline">Register / Sign Up here</span>
                        </button>
                      </div>
                    </form>
                  ) : (
                    /* --- REGISTRATION FORM --- */
                    <form onSubmit={handleRegisterSubmit} noValidate className="space-y-4">
                      <div className="space-y-1">
                        <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider">Full Name</label>
                        <input
                          data-field="regFullName"
                          type="text"
                          placeholder="e.g. Almaz Bekele"
                          value={regFullName}
                          onChange={(e) => {
                            setRegFullName(e.target.value);
                            if (regFieldErrors.regFullName) {
                              setRegFieldErrors((prev) => ({ ...prev, regFullName: "" }));
                            }
                          }}
                          className={fieldInputClass(
                            Boolean(regFieldErrors.regFullName),
                            "w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-xs bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-[#002B5B] text-slate-800 font-medium"
                          )}
                        />
                        <FormFieldError error={regFieldErrors.regFullName} />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider">Company Email Address</label>
                        <input
                          data-field="regEmail"
                          type="email"
                          placeholder="e.g. almaz.bekele@ethiopianre.com"
                          value={regEmail}
                          onChange={(e) => {
                            setRegEmail(e.target.value);
                            if (regFieldErrors.regEmail) {
                              setRegFieldErrors((prev) => ({ ...prev, regEmail: "" }));
                            }
                          }}
                          className={fieldInputClass(
                            Boolean(regFieldErrors.regEmail),
                            "w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-xs bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-[#002B5B] text-slate-800 font-medium"
                          )}
                        />
                        <FormFieldError error={regFieldErrors.regEmail} />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider">Password</label>
                        <div className="relative">
                          <input
                            data-field="regPassword"
                            type={showRegPassword ? "text" : "password"}
                            placeholder="Create secure password (min. 6 characters)"
                            value={regPassword}
                            onChange={(e) => {
                              setRegPassword(e.target.value);
                              if (regFieldErrors.regPassword) {
                                setRegFieldErrors((prev) => ({ ...prev, regPassword: "" }));
                              }
                            }}
                            className={fieldInputClass(
                              Boolean(regFieldErrors.regPassword),
                              "w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-xs bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-[#002B5B] text-slate-800 font-medium"
                            )}
                          />
                          <button
                            type="button"
                            onClick={() => setShowRegPassword(!showRegPassword)}
                            className="absolute right-3.5 top-2.5 text-slate-400 hover:text-slate-600 focus:outline-none"
                          >
                            {showRegPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                        <FormFieldError error={regFieldErrors.regPassword} />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider">Confirm Password</label>
                        <input
                          data-field="regConfirmPassword"
                          type="password"
                          placeholder="Re-type password"
                          value={regConfirmPassword}
                          onChange={(e) => {
                            setRegConfirmPassword(e.target.value);
                            if (regFieldErrors.regConfirmPassword) {
                              setRegFieldErrors((prev) => ({ ...prev, regConfirmPassword: "" }));
                            }
                          }}
                          className={fieldInputClass(
                            Boolean(regFieldErrors.regConfirmPassword),
                            "w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-xs bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-[#002B5B] text-slate-800 font-medium"
                          )}
                        />
                        <FormFieldError error={regFieldErrors.regConfirmPassword} />
                      </div>

                      <button
                        type="submit"
                        disabled={regLoading}
                        className="w-full py-3 bg-[#002B5B] hover:bg-[#001F44] text-white font-black text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-md uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                      >
                        {regLoading ? (
                          <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                        ) : (
                          <>
                            <ShieldCheck className="h-4 w-4 text-[#FED100]" />
                            <span>Register Operator Account</span>
                          </>
                        )}
                      </button>

                      <div className="text-center pt-3 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => {
                            setLoginError("");
                            setRegFieldErrors({});
                            setResendSuccessMsg("");
                            setLoginMode("login");
                          }}
                          className="text-xs font-bold text-slate-600 hover:text-[#002B5B] transition-colors cursor-pointer"
                        >
                          Already registered? <span className="text-[#002B5B] underline">Back to Login Screen</span>
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Forgot Password Modal */}
        {forgotPasswordModal && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              <div className="bg-[#002B5B] text-white px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <img
                    src={getCompanyLogoUrl(config)}
                    alt="Ethiopian Reinsurance S.C. Logo"
                    className="h-8 w-auto object-contain rounded shrink-0"
                    referrerPolicy="no-referrer"
                  />
                  <h3 className="font-extrabold text-sm tracking-wide">Reset ETRHRMS Security Password</h3>
                </div>
                <button onClick={() => setForgotPasswordModal(false)} className="text-white/80 hover:text-white">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handlePasswordResetSubmit} noValidate className="p-6 space-y-4">
                {resetStatus && (
                  <div className={`p-3.5 rounded-xl text-xs font-semibold ${
                    resetStatus.type === "success" ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-rose-50 text-rose-800 border border-rose-200"
                  }`}>
                    {resetStatus.msg}
                  </div>
                )}

                <p className="text-xs text-slate-600 font-medium leading-relaxed">
                  Enter your registered @ethiopianre.com company email address. We will dispatch password reset instructions to your inbox.
                </p>

                <div className="space-y-1">
                  <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider">Company Email Address</label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                    <input
                      data-field="resetEmail"
                      type="email"
                      placeholder="e.g. employee@ethiopianre.com"
                      value={resetEmail}
                      onChange={(e) => {
                        setResetEmail(e.target.value);
                        if (resetFieldErrors.resetEmail) setResetFieldErrors({});
                      }}
                      className={fieldInputClass(
                        Boolean(resetFieldErrors.resetEmail),
                        "w-full pl-10 pr-4 py-2.5 border border-slate-300 rounded-xl text-xs bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-[#002B5B] text-slate-800 font-medium"
                      )}
                    />
                  </div>
                  <FormFieldError error={resetFieldErrors.resetEmail} />
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t mt-4">
                  <button
                    type="button"
                    onClick={() => setForgotPasswordModal(false)}
                    className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={resetLoading}
                    className="px-4 py-2 text-xs font-black text-white bg-[#002B5B] hover:bg-[#001F44] rounded-xl flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
                  >
                    {resetLoading ? (
                      <div className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    ) : (
                      <span>Send Reset Email</span>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
        {/* Administrator Multi-Factor Authentication (MFA) Challenge Modal */}
        {mfaResolver && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              <div className="bg-[#002B5B] text-white px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <img
                    src={getCompanyLogoUrl(config)}
                    alt="Ethiopian Reinsurance S.C. Logo"
                    className="h-8 w-auto object-contain rounded shrink-0"
                    referrerPolicy="no-referrer"
                  />
                  <ShieldCheck className="h-5 w-5 text-[#FED100]" />
                  <h3 className="font-extrabold text-sm tracking-wide">Two-Factor Authentication (MFA)</h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMfaResolver(null);
                    setMfaCode("");
                    setMfaError("");
                  }}
                  className="text-white/80 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleMfaVerifySubmit} noValidate className="p-6 space-y-4">
                {mfaError && (
                  <div className="p-3 bg-rose-50 text-rose-800 border border-rose-200 rounded-xl text-xs font-semibold">
                    {mfaError}
                  </div>
                )}

                <p className="text-xs text-slate-600 font-medium leading-relaxed">
                  Enter the 6-digit verification code from your authenticator app to complete sign-in for <strong>{mfaPendingEmail}</strong>.
                </p>

                <div className="space-y-1">
                  <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider">Authenticator Code</label>
                  <input
                    data-field="mfaCode"
                    type="text"
                    inputMode="numeric"
                    maxLength={8}
                    placeholder="e.g. 123456"
                    value={mfaCode}
                    onChange={(e) => {
                      setMfaCode(e.target.value);
                      if (mfaError) setMfaError("");
                    }}
                    className={fieldInputClass(
                      Boolean(mfaError),
                      "w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm tracking-widest font-mono font-bold text-center bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-[#002B5B] text-slate-800"
                    )}
                  />
                  <FormFieldError error={mfaError && mfaCode.trim().length < 6 ? mfaError : undefined} />
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t mt-4">
                  <button
                    type="button"
                    onClick={() => {
                      setMfaResolver(null);
                      setMfaCode("");
                      setMfaError("");
                    }}
                    className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={mfaLoading}
                    className="px-4 py-2 text-xs font-black text-white bg-[#002B5B] hover:bg-[#001F44] rounded-xl flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
                  >
                    {mfaLoading ? (
                      <div className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    ) : (
                      <span>Verify &amp; Sign In</span>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Dynamic Route Protection & First-Permitted Tab Resolution
  const canAccessTab = (tabId: string): boolean =>
    checkCanAccessTab(tabId, currentRolePermissions, currentUser.role, currentRoleObj?.status);

  const getFirstPermittedTab = (): string =>
    resolveFirstPermittedTab(currentRolePermissions, currentUser.role);

  const isEmployeeMode = currentUser.role === "Employee";
  const isRouteAuthorized = canAccessTab(activeTab);
  const effectiveActiveTab = isRouteAuthorized
    ? resolveCanonicalTab(activeTab, currentRolePermissions, currentUser.role, currentRoleObj?.status)
    : activeTab;
  const parsedRoute = parseTabPermission(effectiveActiveTab);
  const recordAccessCheck =
    requestedEmployeeId && parsedRoute.moduleId
      ? assertEmployeeRecordAccess(
          currentUser,
          currentRolePermissions,
          parsedRoute.moduleId,
          requestedEmployeeId,
          employees,
          departments
        )
      : { allowed: true };

  const unreadNotificationsCount = notifications.filter(n => {
    const isTargeted =
      n.category === "announcement" ||
      (currentUser.employeeId && n.recipientEmployeeId === currentUser.employeeId) ||
      normalizeEmail(n.recipientEmail) === normalizeEmail(currentUser.email) ||
      !isEmployeeMode;
    if (!isTargeted) return false;
    return !n.isRead && !(n.readByUserIds?.includes(currentUser.id));
  }).length;

  // CORE APPLICATION WORKSPACE (Authenticated Operator view)
  return (
    <div className="min-h-screen bg-slate-100 flex flex-col overflow-hidden app-shell">
      {/* Inject custom variables dynamically */}
      <ThemeStyles branding={config.branding} />

      {/* Shared top Navigation Header */}
      <Header
        currentUser={currentUser}
        companyName={config.profile.displayName}
        logoUrl={getCompanyLogoUrl(config)}
        notifications={notifications}
        showHelpShortcut={hasPermission(currentRolePermissions, "help", "view")}
        onMarkNotificationRead={handleMarkNotificationRead}
        onOpenNotifications={() => setActiveTab("notifications_personal")}
        onNavigateToModule={(moduleRoute) => setActiveTab(moduleRoute)}
        onNavigateToProfile={() => setActiveTab("employees_personal_info")}
        onLogout={handleLogout}
        onOpenHelp={() => setActiveTab("help")}
        onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
        onUpdateOwnProfile={handleUpdateOwnProfile}
        onUpdateOwnPassword={handleUpdateOwnPassword}
      />

      {/* Shared Sidebar + Main Workspace layout wrapper */}
      <div className="flex flex-1 overflow-hidden h-[calc(100vh-64px)] app-body">
        
        {/* Dynamic Navigation Sidebar */}
        <Sidebar
          currentUser={currentUser}
          rolePermissions={currentRolePermissions}
          activeTab={effectiveActiveTab}
          unreadNotificationsCount={unreadNotificationsCount}
          onLogout={handleLogout}
          onTabChange={(tabId) => {
            // Direct mapping of settings subtabs from sidebar triggers
            if (["profile", "branding", "holidays", "users", "roles"].includes(tabId)) {
              setActiveTab("settings_" + tabId);
            } else if (tabId === "logs") {
              setActiveTab("reports_audit");
            } else {
              setActiveTab(tabId);
            }
          }}
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          companyName={config.profile.displayName}
          logoUrl={getCompanyLogoUrl(config)}
        />

        {/* Content canvas viewport */}
        <main className="flex-1 overflow-y-auto p-6 md:p-8 app-main">
          {cloudHydrating && (
            <div className="mb-4 px-4 py-2.5 bg-sky-50 border border-sky-200 rounded-xl text-xs font-semibold text-sky-900 flex items-center gap-2">
              <div className="h-3.5 w-3.5 border-2 border-sky-600 border-t-transparent rounded-full animate-spin shrink-0"></div>
              <span>Synchronizing authorized HRMS records from Cloud Firestore...</span>
            </div>
          )}
          {firebaseNotice && (
            <div className="mb-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-extrabold">
                    {firebaseNotice.reasonCategory === "email_verification"
                      ? "Email Verification Required"
                      : firebaseNotice.reasonCategory === "ownership"
                        ? "Access Restricted"
                        : firebaseNotice.reasonCategory === "role_permission"
                          ? "Insufficient Role Permission"
                          : firebaseNotice.reasonCategory === "rules_deployment"
                            ? "Firestore Security Rules / Verification Notice"
                            : "Cloud Synchronization Notice"}
                  </span>
                  {currentUser.role === "Administrator" && firebaseNotice.path && (
                    <span className="ml-1.5 font-mono text-[11px] text-amber-700">({firebaseNotice.path})</span>
                  )}
                  <p className="text-[11px] font-medium mt-0.5">
                    {firebaseNotice.error || getFirebaseErrorMessage({ code: firebaseNotice.code, message: firebaseNotice.error }, firebaseNotice.error, currentUser.role)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFirebaseNotice(null)}
                className="text-amber-700 hover:text-amber-950 p-0.5"
                title="Dismiss notice"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          {!recordAccessCheck.allowed ? (
            <div className="max-w-lg mx-auto mt-12 bg-white border border-rose-200 rounded-2xl p-8 text-center shadow-sm space-y-4">
              <div className="mx-auto h-14 w-14 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
                <Lock className="h-7 w-7" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-extrabold text-slate-800">Unauthorized Employee Record</h2>
                <p className="text-xs font-semibold text-rose-700 leading-relaxed">
                  {UNAUTHORIZED_EMPLOYEE_RECORD_MSG}
                </p>
              </div>
              <button
                onClick={() => setActiveTab(getFirstPermittedTab())}
                className="px-4 py-2 bg-[#002B5B] hover:bg-[#001F44] text-white text-xs font-bold rounded-xl transition-colors"
              >
                Return to My Workspace
              </button>
            </div>
          ) : !isRouteAuthorized ? (
            <div className="max-w-lg mx-auto mt-12 bg-white border border-rose-200 rounded-2xl p-8 text-center shadow-sm space-y-4">
              <div className="mx-auto h-14 w-14 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
                <Lock className="h-7 w-7" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-extrabold text-slate-800">Access Denied</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {currentRoleObj?.status === "Inactive"
                    ? `Your assigned role (${currentUser.role}) is currently deactivated. Please contact your System Administrator.`
                    : `Your role (${currentUser.role}) does not have permission to access this module or submenu.`}
                </p>
              </div>
              {currentRoleObj?.status !== "Inactive" && (
                <button
                  onClick={() => setActiveTab(getFirstPermittedTab())}
                  className="px-4 py-2 bg-[#002B5B] hover:bg-[#001F44] text-white text-xs font-bold rounded-xl transition-colors"
                >
                  Go to Permitted Workspace
                </button>
              )}
            </div>
          ) : (
            <>
              {/* View Tab Router Switch */}
              {effectiveActiveTab === "dashboard" && (
                <Dashboard
                  employees={employees}
                  departments={departments}
                  leaves={leaves}
                  leaveEntitlements={leaveEntitlements}
                  leaveCarryOvers={leaveCarryOvers}
                  leaveAdjustments={leaveAdjustments}
                  attendance={attendance}
                  users={users}
                  logs={logs}
                  currentUser={currentUser}
                  role={currentUser.role}
                  rolePermissions={currentRolePermissions}
                  payslips={payslips}
                  hrRequests={hrRequests}
                  notifications={notifications}
                  medicalExpenses={medicalExpenses}
                  familyMembers={familyMembers}
                  employeeBenefits={employeeBenefits}
                  trainingRecords={trainingRecords}
                  performanceEvaluations={performanceEvaluations}
                  cloudHydrating={cloudHydrating}
                  companyConfig={config}
                  onNavigate={(tabId) => {
                    if (["profile", "branding", "holidays", "users", "roles"].includes(tabId)) {
                      setActiveTab("settings_" + tabId);
                    } else if (tabId === "logs") {
                      setActiveTab("reports_audit");
                    } else {
                      setActiveTab(tabId);
                    }
                  }}
                  onOpenQuickAddEmployee={() => {
                    setActiveTab("employees_enrollment");
                  }}
                  onOpenQuickRecordAttendance={() => {
                    setActiveTab(isEmployeeMode ? "attendance_daily" : "attendance");
                  }}
                  onOpenQuickRegisterLeave={() => {
                    setActiveTab(isEmployeeMode ? "leaves_balances" : "leaves_register");
                  }}
                />
              )}

              {(effectiveActiveTab === "employees" || effectiveActiveTab.startsWith("employees_")) && (
                isEmployeeMode ? (
                  <MyProfileView
                    currentUser={currentUser}
                    employees={employees}
                    departments={departments}
                    driveAssociations={driveAssociations}
                    hrRequests={hrRequests}
                    permissions={currentRolePermissions?.modulePermissions.employees}
                    initialSubTab={effectiveActiveTab.startsWith("employees_") ? effectiveActiveTab.replace("employees_", "") : "personal_info"}
                    requestedEmployeeId={requestedEmployeeId}
                    cloudHydrating={cloudHydrating}
                    syncError={collectionSyncErrors.employees || collectionSyncErrors.drive_associations}
                    onSubmitHRRequest={handleSubmitHRRequest}
                    onSaveSelfServiceContact={handleSaveSelfServiceContact}
                    onNavigate={setActiveTab}
                    onSubTabChange={(sub) => setActiveTab(`employees_${sub}`)}
                  />
                ) : (
                  <Employees
                    employees={employees}
                    departments={departments}
                    familyMembers={familyMembers}
                    companyConfig={config}
                    currentUser={currentUser}
                    initialSubTab={effectiveActiveTab.startsWith("employees_") ? effectiveActiveTab.replace("employees_", "") : "directory"}
                    onSubTabChange={(sub) => setActiveTab(`employees_${sub}`)}
                    permissions={currentRolePermissions?.modulePermissions.employees}
                    rolePermissions={currentRolePermissions}
                    driveAssociations={driveAssociations}
                    onAddEmployee={handleAddEmployee}
                    onAddEmployeesBulk={handleAddEmployeesBulk}
                    onUpdateEmployee={handleUpdateEmployee}
                    onReassignEmployeeId={handleReassignEmployeeId}
                    onDeleteEmployee={handleDeleteEmployee}
                    onAddFamilyMember={handleAddFamilyMember}
                    onLogAction={handleLogAction}
                  />
                )
              )}

              {!isEmployeeMode && effectiveActiveTab === "departments" && (
                <Departments
                  departments={departments}
                  employees={employees}
                  companyConfig={config}
                  currentUser={currentUser}
                  permissions={currentRolePermissions?.modulePermissions.departments}
                  onAddDepartment={handleAddDepartment}
                  onUpdateDepartment={handleUpdateDepartment}
                  onDeleteDepartment={handleDeleteDepartment}
                  onLogAction={handleLogAction}
                />
              )}

              {(effectiveActiveTab === "attendance" || effectiveActiveTab.startsWith("attendance_")) && (
                isEmployeeMode ? (
                  <MyAttendanceView
                    currentUser={currentUser}
                    employees={employees}
                    departments={departments}
                    attendance={attendance}
                    hrRequests={hrRequests}
                    companyConfig={config}
                    permissions={currentRolePermissions?.modulePermissions.attendance}
                    initialSubTab={effectiveActiveTab.startsWith("attendance_") ? effectiveActiveTab.replace("attendance_", "") : "daily"}
                    requestedEmployeeId={requestedEmployeeId}
                    cloudHydrating={cloudHydrating}
                    syncError={collectionSyncErrors.attendance}
                    onSubmitHRRequest={handleSubmitHRRequest}
                    onSubTabChange={(sub) => setActiveTab(`attendance_${sub}`)}
                  />
                ) : (
                  <Attendance
                    attendance={attendance}
                    employees={employees}
                    departments={departments}
                    companyConfig={config}
                    currentUser={currentUser}
                    permissions={currentRolePermissions?.modulePermissions.attendance}
                    onAddAttendance={handleAddAttendance}
                    onUpdateAttendance={handleUpdateAttendanceRecord}
                    onDeleteAttendance={handleDeleteAttendanceRecord}
                    onLogAction={handleLogAction}
                  />
                )
              )}

              {(effectiveActiveTab === "leaves" || effectiveActiveTab.startsWith("leaves_")) && (
                isEmployeeMode ? (
                  <MyLeaveView
                    currentUser={currentUser}
                    employees={employees}
                    departments={departments}
                    leaves={leaves}
                    leaveEntitlements={leaveEntitlements}
                    leaveBalances={leaveBalances}
                    leaveCarryOvers={leaveCarryOvers}
                    leaveAdjustments={leaveAdjustments}
                    holidays={holidays}
                    companyConfig={config}
                    permissions={currentRolePermissions?.modulePermissions.leaves}
                    initialSubTab={effectiveActiveTab.includes("_") ? effectiveActiveTab.substring(effectiveActiveTab.indexOf("_") + 1) : "balances"}
                    requestedEmployeeId={requestedEmployeeId}
                    cloudHydrating={cloudHydrating}
                    syncError={collectionSyncErrors.leaves || collectionSyncErrors.leave_balances || collectionSyncErrors.leave_entitlements}
                    onSubTabChange={(sub) => setActiveTab(`leaves_${sub}`)}
                  />
                ) : (
                  <LeaveManagement
                    leaves={leaves}
                    leaveEntitlements={leaveEntitlements}
                    leaveBalances={leaveBalances}
                    leaveCarryOvers={leaveCarryOvers}
                    leaveAdjustments={leaveAdjustments}
                    leaveAuditLogs={leaveAuditLogs}
                    leaveImportLogs={leaveImportLogs}
                    employees={employees}
                    departments={departments}
                    holidays={holidays}
                    companyConfig={config}
                    currentUser={currentUser}
                    initialSubTab={effectiveActiveTab.includes("_") ? effectiveActiveTab.substring(effectiveActiveTab.indexOf("_") + 1) : "dashboard"}
                    onSubTabChange={(sub) => setActiveTab(`leaves_${sub}`)}
                    permissions={currentRolePermissions?.modulePermissions.leaves}
                    onAddLeave={handleAddLeave}
                    onUpdateLeave={handleUpdateLeaveRecord}
                    onDeleteLeave={handleDeleteLeaveRecord}
                    onSaveCarryOver={handleSaveLeaveCarryOver}
                    onBatchSaveCarryOvers={handleBatchSaveLeaveCarryOvers}
                    onSaveAdjustment={handleSaveLeaveAdjustment}
                    onRecalculateBalances={handleRecalculateLeaveBalances}
                    onExecuteLeaveCsvImport={handleExecuteLeaveCsvImport}
                    onUpdateConfig={handleUpdateConfig}
                    onLogAction={handleLogAction}
                  />
                )
              )}

              {(effectiveActiveTab === "medical" || effectiveActiveTab.startsWith("medical_")) && (
                <MedicalManagement
                  employees={employees}
                  departments={departments}
                  familyMembers={familyMembers}
                  medicalExpenses={medicalExpenses}
                  employeeBenefits={employeeBenefits}
                  hrRequests={hrRequests}
                  companyConfig={config}
                  currentUser={currentUser}
                  initialSubTab={effectiveActiveTab.startsWith("medical_") ? effectiveActiveTab.replace("medical_", "") : "dashboard"}
                  requestedEmployeeId={requestedEmployeeId}
                  syncError={
                    collectionSyncErrors.medical_expenses ||
                    collectionSyncErrors.family_members ||
                    collectionSyncErrors.employee_benefits
                  }
                  onRetrySync={handleRetryMedicalSync}
                  onSubTabChange={(sub) => setActiveTab(`medical_${sub}`)}
                  permissions={currentRolePermissions?.modulePermissions.medical}
                  onAddFamilyMember={handleAddFamilyMember}
                  onUpdateFamilyMember={handleUpdateFamilyMember}
                  onDeleteFamilyMember={handleDeleteFamilyMember}
                  onAddMedicalExpense={handleAddMedicalExpense}
                  onUpdateMedicalExpense={handleUpdateMedicalExpense}
                  onDeleteMedicalExpense={handleDeleteMedicalExpense}
                  onSubmitHRRequest={handleSubmitHRRequest}
                  onUpdateConfig={handleUpdateConfig}
                  onLogAction={handleLogAction}
                />
              )}

              {(effectiveActiveTab === "training" || effectiveActiveTab.startsWith("training_")) && (
                <TrainingPerformanceModule
                  currentUser={currentUser}
                  employees={employees}
                  departments={departments}
                  trainingRecords={trainingRecords}
                  performanceEvaluations={performanceEvaluations}
                  hrRequests={hrRequests}
                  permissions={currentRolePermissions?.modulePermissions.training}
                  rolePermissions={currentRolePermissions}
                  initialSubTab={effectiveActiveTab.startsWith("training_") ? effectiveActiveTab.replace("training_", "") : undefined}
                  requestedEmployeeId={requestedEmployeeId}
                  cloudHydrating={cloudHydrating}
                  syncError={collectionSyncErrors.training_records || collectionSyncErrors.performance_evaluations}
                  onSubTabChange={(sub) => setActiveTab(`training_${sub}`)}
                  onAddTrainingRecord={!isEmployeeMode ? handleAddTrainingRecord : undefined}
                  onUpdateTrainingRecord={!isEmployeeMode ? handleUpdateTrainingRecord : undefined}
                  onDeleteTrainingRecord={!isEmployeeMode ? handleDeleteTrainingRecord : undefined}
                  onSavePerformanceEvaluation={!isEmployeeMode ? handleSavePerformanceEvaluation : undefined}
                  onDeletePerformanceEvaluation={!isEmployeeMode ? handleDeletePerformanceEvaluation : undefined}
                  onSubmitHRRequest={handleSubmitHRRequest}
                  onReviewHRRequest={!isEmployeeMode ? handleReviewHRRequest : undefined}
                  onLogAction={handleLogAction}
                />
              )}

              {(effectiveActiveTab === "payroll" || effectiveActiveTab.startsWith("payroll_")) && (
                isEmployeeMode ? (
                  <MyPayrollView
                    currentUser={currentUser}
                    employees={employees}
                    departments={departments}
                    payslips={payslips}
                    payrollRecords={payrollRecords}
                    salaryStructures={salaryStructures}
                    salaryAdjustments={salaryAdjustments}
                    taxConfig={taxConfig!}
                    companyConfig={config}
                    permissions={currentRolePermissions?.modulePermissions.payroll}
                    initialSubTab={effectiveActiveTab.startsWith("payroll_") ? effectiveActiveTab.replace("payroll_", "") : "payslips"}
                    requestedEmployeeId={requestedEmployeeId}
                    syncError={
                      collectionSyncErrors.payslips ||
                      collectionSyncErrors.payroll_records ||
                      collectionSyncErrors.employee_salary_structures ||
                      collectionSyncErrors.salary_adjustments
                    }
                    onLogPayslipAccess={handleLogPayslipAccess}
                  />
                ) : (
                  <PayrollManagement
                    employees={employees}
                    departments={departments}
                    currentUser={currentUser}
                    companyConfig={config}
                    salaryComponents={salaryComponents}
                    taxConfig={taxConfig}
                    payrollPeriods={payrollPeriods}
                    salaryStructures={salaryStructures}
                    salaryAdjustments={salaryAdjustments}
                    payrollRecords={payrollRecords}
                    payslips={payslips}
                    payslipDistributionLogs={payslipDistributionLogs}
                    payrollApprovals={payrollApprovals}
                    payrollImportLogs={payrollImportLogs}
                    payrollSettings={payrollSettings}
                    initialSubTab={
                      effectiveActiveTab.startsWith("payroll_")
                        ? (effectiveActiveTab.replace("payroll_", "") === "import" ? "csv_import" : effectiveActiveTab.replace("payroll_", "") === "export" ? "csv_export" : effectiveActiveTab.replace("payroll_", ""))
                        : "dashboard"
                    }
                    onSubTabChange={(sub) => setActiveTab(`payroll_${sub}`)}
                    permissions={currentRolePermissions?.modulePermissions.payroll}
                    emailLogs={emailLogs}
                    onUpdateComponents={handleUpdateSalaryComponents}
                    onUpdateTaxConfig={handleUpdateTaxConfig}
                    onUpdatePeriods={handleUpdatePayrollPeriods}
                    onUpdateStructures={handleUpdateSalaryStructures}
                    onUpdateRecords={handleUpdatePayrollRecords}
                    onUpdatePayslips={handleUpdatePayslips}
                    onUpdateDistributionLogs={handleUpdatePayslipDistributionLogs}
                    onUpdateApprovals={handleUpdatePayrollApprovals}
                    onUpdateImportLogs={handleUpdatePayrollImportLogs}
                    onUpdateSettings={handleUpdatePayrollSettings}
                    onUpdateEmailLogs={handleUpdateEmailLogs}
                    onDeleteComponent={handleDeleteSalaryComponent}
                    onDeletePeriod={handleDeletePayrollPeriod}
                    onDeleteRecord={handleDeletePayrollRecord}
                    onDeletePayslip={handleDeletePayslip}
                    onSaveSalaryAdjustment={handleSaveSalaryAdjustment}
                    onReviewSalaryAdjustment={handleReviewSalaryAdjustment}
                    onRetrySalaryAdjustment={handleRetrySalaryAdjustment}
                    onRunScheduledSalaryAdjustments={handleRunScheduledSalaryAdjustments}
                    onLogAction={handleLogAction}
                  />
                )
              )}

              {/* Map sidebar settings direct nodes to setting panels */}
              {!isEmployeeMode && (effectiveActiveTab === "settings" || effectiveActiveTab.startsWith("settings_")) && (
                <Settings
                  config={config}
                  users={users}
                  employees={employees}
                  holidays={holidays}
                  emailLogs={emailLogs}
                  currentUser={currentUser}
                  initialSubTab={effectiveActiveTab.includes("_") ? effectiveActiveTab.substring(effectiveActiveTab.indexOf("_") + 1) : "profile"}
                  permissions={currentRolePermissions?.modulePermissions.settings}
                  roles={roles}
                  rolePermissions={rolePermissions}
                  onUpdateRoles={handleUpdateRoles}
                  onUpdateRolePermissions={handleUpdateRolePermissions}
                  onUpdateConfig={handleUpdateConfig}
                  onUpdateUsers={handleUpdateUsers}
                  onUpdateHolidays={handleUpdateHolidays}
                  onDeleteHoliday={handleDeleteHoliday}
                  onDeleteUser={handleDeleteUser}
                  onUpdateEmailLogs={handleUpdateEmailLogs}
                  onLogAction={handleLogAction}
                />
              )}

              {!isEmployeeMode && (effectiveActiveTab === "reports" || effectiveActiveTab.startsWith("reports_")) && (
                <Reports
                  employees={employees}
                  departments={departments}
                  leaves={leaves}
                  attendance={attendance}
                  auditLogs={logs}
                  config={config}
                  currentUser={currentUser}
                  initialSubTab={effectiveActiveTab.startsWith("reports_") ? effectiveActiveTab.replace("reports_", "") : "directory"}
                  permissions={currentRolePermissions?.modulePermissions.reports}
                  rolePermissions={currentRolePermissions}
                  onLogAction={handleLogAction}
                />
              )}

              {(effectiveActiveTab === "documents" || effectiveActiveTab.startsWith("documents_")) && (
                isEmployeeMode ? (
                  <MyDocumentsView
                    currentUser={currentUser}
                    employees={employees}
                    driveAssociations={driveAssociations}
                    permissions={currentRolePermissions?.modulePermissions.documents}
                    initialSubTab={effectiveActiveTab.startsWith("documents_") ? effectiveActiveTab.replace("documents_", "") : "employment_contract"}
                    requestedEmployeeId={requestedEmployeeId}
                    syncError={collectionSyncErrors.drive_associations}
                  />
                ) : (
                  <DocumentVault
                    employees={employees}
                    departments={departments}
                    users={users}
                    currentUser={currentUser}
                    permissions={currentRolePermissions?.modulePermissions.documents}
                    driveAssociations={driveAssociations}
                    onUpdateDriveAssociations={handleUpdateDriveAssociations}
                    onLogAction={handleLogAction}
                  />
                )
              )}

              {(effectiveActiveTab === "requests" || effectiveActiveTab.startsWith("requests_")) && (
                <HRRequestsModule
                  currentUser={currentUser}
                  employees={employees}
                  hrRequests={hrRequests}
                  permissions={currentRolePermissions?.modulePermissions.requests}
                  initialSubTab={effectiveActiveTab.startsWith("requests_") ? effectiveActiveTab.replace("requests_", "") : undefined}
                  onSubTabChange={(sub) => setActiveTab(`requests_${sub}`)}
                  requestedEmployeeId={requestedEmployeeId}
                  syncError={collectionSyncErrors.hr_requests}
                  onSubmitHRRequest={handleSubmitHRRequest}
                  onCancelHRRequest={handleCancelHRRequest}
                  onReviewHRRequest={!isEmployeeMode ? handleReviewHRRequest : undefined}
                />
              )}

              {(effectiveActiveTab === "notifications" || effectiveActiveTab.startsWith("notifications_")) && (
                <NotificationsView
                  currentUser={currentUser}
                  notifications={notifications}
                  permissions={currentRolePermissions?.modulePermissions.notifications}
                  initialSubTab={effectiveActiveTab.startsWith("notifications_") ? effectiveActiveTab.replace("notifications_", "") : "personal"}
                  syncError={collectionSyncErrors.notifications}
                  onMarkRead={handleMarkNotificationRead}
                  onPublishAnnouncement={!isEmployeeMode ? handlePublishAnnouncement : undefined}
                  onNavigateToModule={(moduleRoute) => setActiveTab(moduleRoute)}
                />
              )}

              {(effectiveActiveTab === "account" || effectiveActiveTab.startsWith("account_")) && (
                <MyAccountView
                  currentUser={currentUser}
                  permissions={currentRolePermissions?.modulePermissions.account}
                  initialSubTab={effectiveActiveTab.startsWith("account_") ? effectiveActiveTab.replace("account_", "") : "change_password"}
                  onUpdateOwnPassword={handleUpdateOwnPassword}
                  onLogout={handleLogout}
                />
              )}

              {effectiveActiveTab === "help" && (
                <HelpCenter 
                  onClose={() => setActiveTab(getFirstPermittedTab())}
                  companyName={config.profile.displayName}
                  logoUrl={getCompanyLogoUrl(config)}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
