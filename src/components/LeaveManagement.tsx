import React, { useState, useEffect, useMemo } from "react";
import {
  LeaveRecord,
  Employee,
  Department,
  PublicHoliday,
  CompanyConfig,
  User,
  ModulePermission,
  LeaveTypeConfig,
  LeaveYearConfig,
  LeaveEntitlement,
  EmployeeLeaveBalance,
  LeaveCarryOverRecord,
  LeaveBalanceAdjustment,
  LeaveAdjustmentType,
  ActivityLog,
  LeaveImportLog,
  OpeningBalanceInterpretation,
} from "../types";
import {
  calculateWorkingDaysCount,
  calculateEmployeeLeaveBalance,
  computeAllEmployeeLeaveBalances,
  computeCarryOverEligibility,
  reconcileEmployeeLeaveBalances,
  findOverlappingLeaves,
  generateLeaveReferenceNumber,
  inferLeaveYear,
  CarryOverCandidate,
} from "../utils/leaveUtils";
import {
  UNIFIED_LEAVE_CSV_HEADERS,
  generateUnifiedLeaveCsvTemplate,
  generateUnifiedLeaveSampleCsv,
  parseLeaveCsvText,
  validateUnifiedLeaveCsvRows,
  generateLeaveCsvErrorReport,
  buildLeaveImportCommitPlan,
  ParsedLeaveCsvRow,
  ValidatedLeaveCsvRow,
  LeaveCsvValidationSummary,
  LeaveCsvImportCommitPlan,
} from "../utils/leaveCsvImport";
import { getDepartmentHeadManagedDeptIds, resolveOwnEmployeeRecord } from "../utils/rbacUtils";
import { formatReportDateTime, ReportExportPayload } from "../utils/reportBranding";
import CompanyReportHeader from "./reports/CompanyReportHeader";
import ReportPrintButton from "./reports/ReportPrintButton";
import ReportPDFExportButton from "./reports/ReportPDFExportButton";
import {
  Plus,
  Search,
  Edit,
  Trash2,
  Calendar,
  CalendarDays,
  X,
  Save,
  FileSpreadsheet,
  RefreshCw,
  Ban,
  Info,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Sliders,
  ChevronRight,
  Download,
  UserCheck,
  Layers,
  Award,
  ShieldCheck,
  Upload,
  ExternalLink,
  History,
  ArrowRightLeft,
  Scale,
  FileCheck2,
  Lock,
} from "lucide-react";
import { uploadFileToStorage } from "../firebase";
import {
  validateLeaveApplicationForm,
  validateLeaveAdjustmentForm,
  validateCarryOverForm,
  validateLeaveTypeForm,
  validateLeaveYearForm,
  validateDocumentUpload,
  focusFirstInvalidField,
  sanitizeEmployeeDocId,
} from "../utils/validation";
import { FormFieldError, ValidationSummary, fieldInputClass } from "./ui/FormFeedback";
import { useToast, ConfirmDialog } from "./ui/ToastProvider";

interface LeaveManagementProps {
  leaves: LeaveRecord[];
  leaveEntitlements?: LeaveEntitlement[];
  leaveBalances?: EmployeeLeaveBalance[];
  leaveCarryOvers?: LeaveCarryOverRecord[];
  leaveAdjustments?: LeaveBalanceAdjustment[];
  leaveAuditLogs?: ActivityLog[];
  leaveImportLogs?: LeaveImportLog[];
  employees: Employee[];
  departments: Department[];
  holidays: PublicHoliday[];
  companyConfig: CompanyConfig;
  currentUser: User | null;
  initialSubTab?: string;
  onSubTabChange?: (subTab: string) => void;
  permissions?: ModulePermission;
  onAddLeave: (record: LeaveRecord) => boolean;
  onUpdateLeave: (record: LeaveRecord) => void;
  onDeleteLeave?: (id: string) => boolean;
  onSaveCarryOver?: (record: LeaveCarryOverRecord) => Promise<{ ok: boolean; error?: string }>;
  onBatchSaveCarryOvers?: (
    records: LeaveCarryOverRecord[],
    sourceYear: string,
    destinationYear: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onSaveAdjustment?: (adj: LeaveBalanceAdjustment) => Promise<{ ok: boolean; error?: string }>;
  onRecalculateBalances?: (
    leaveYear: string
  ) => Promise<{ ok: boolean; updatedCount: number; createdEntitlements: number; error?: string }>;
  onExecuteLeaveCsvImport?: (
    plan: LeaveCsvImportCommitPlan
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateConfig: (config: CompanyConfig) => void;
  onLogAction: (module: string, action: string, record: string, details: string) => void;
}

const ALLOWED_SUBTABS = [
  "dashboard",
  "register",
  "history",
  "balances",
  "carry_over",
  "adjustments",
  "reconciliation",
  "import",
  "calendar",
  "config",
  "reports",
];

const SUBTAB_META: Record<string, { label: string }> = {
  dashboard: { label: "Dashboard" },
  register: { label: "Register Leave" },
  history: { label: "Leave History" },
  balances: { label: "Leave Balances" },
  carry_over: { label: "Carry-Over" },
  adjustments: { label: "Adjustments" },
  reconciliation: { label: "Reconciliation" },
  import: { label: "Leave Data Import" },
  calendar: { label: "Calendar" },
  config: { label: "Configuration" },
  reports: { label: "Reports" },
};

const ADJUSTMENT_TYPES: LeaveAdjustmentType[] = [
  "Credit",
  "Debit",
  "Correction",
  "Carry-Over",
  "Expiry / Forfeiture",
];

export default function LeaveManagement({
  leaves,
  leaveEntitlements = [],
  leaveBalances = [],
  leaveCarryOvers = [],
  leaveAdjustments = [],
  leaveAuditLogs = [],
  leaveImportLogs = [],
  employees,
  departments,
  holidays,
  companyConfig,
  currentUser,
  initialSubTab = "dashboard",
  onSubTabChange,
  permissions,
  onAddLeave,
  onUpdateLeave,
  onDeleteLeave,
  onSaveCarryOver,
  onBatchSaveCarryOvers,
  onSaveAdjustment,
  onRecalculateBalances,
  onExecuteLeaveCsvImport,
  onUpdateConfig,
  onLogAction,
}: LeaveManagementProps) {
  const toast = useToast();

  // Role & Permission Guards
  const isEmployeeRole = currentUser?.role === "Employee";
  const isDeptHead = currentUser?.role === "Department Head";
  const isAdminUser = currentUser?.role === "Administrator";
  const isAuthorizedHROperator =
    currentUser?.role === "Administrator" ||
    currentUser?.role === "HR Officer" ||
    currentUser?.role === "HR Manager";

  const canCreate = permissions ? permissions.actions.create : isAuthorizedHROperator;
  const canEdit = permissions ? permissions.actions.edit : isAuthorizedHROperator;
  const canDelete = permissions ? permissions.actions.delete : isAuthorizedHROperator;
  const canApprove = permissions ? permissions.actions.approve : isAuthorizedHROperator;
  const canExport = permissions ? permissions.actions.export : true;
  const canPrint = permissions ? permissions.actions.print : canExport;

  // Hard enforcement: Department Heads & Employees cannot create/edit/adjust/carry-over/reconcile/import
  const canRegisterLeave = isAuthorizedHROperator && canCreate;
  const canModifyLeave = isAuthorizedHROperator && (canEdit || canApprove);
  const canDeleteLeave = isAuthorizedHROperator && canDelete;
  const canManageCarryOver = isAuthorizedHROperator && (canEdit || canApprove);
  const canAdjustBalance = isAuthorizedHROperator && (canEdit || canApprove);
  const canReconcile = isAuthorizedHROperator && (canEdit || canApprove);
  const canImportLeave = isAuthorizedHROperator && (canCreate || canEdit || Boolean(permissions?.actions.manage));
  const canEditConfig = isAuthorizedHROperator && canEdit;

  const canViewSub = (subId: string) => {
    if (subId === "register" && !canRegisterLeave) return false;
    if (subId === "import" && !canImportLeave) return false;
    if (!permissions) {
      if (subId === "config") return currentUser?.role === "Administrator" || currentUser?.role === "Auditor";
      return true;
    }
    return permissions.submenus[subId] !== false;
  };

  const effectiveScope = isEmployeeRole ? "own" : permissions?.dataScope || (isDeptHead ? "team" : "all");
  const managedDeptIds = useMemo(
    () => (isDeptHead || effectiveScope === "team" ? getDepartmentHeadManagedDeptIds(currentUser, departments, employees) : []),
    [isDeptHead, effectiveScope, currentUser, departments, employees]
  );
  const ownEmp = useMemo(() => resolveOwnEmployeeRecord(currentUser, employees), [currentUser, employees]);
  const myEmpId = ownEmp?.employeeId || currentUser?.employeeId;

  const isRecordInScope = (employeeId: string) => {
    if (effectiveScope === "own") return Boolean(myEmpId && employeeId === myEmpId);
    if (effectiveScope === "team" && managedDeptIds.length > 0) {
      const emp = employees.find((e) => e.employeeId === employeeId);
      return emp ? managedDeptIds.includes(emp.departmentId) : false;
    }
    return true;
  };

  const normalizeSubTab = (tab?: string) => (tab === "applications" ? "history" : tab || "dashboard");

  const [activeSubTab, setActiveSubTab] = useState<string>(() => {
    const normalized = normalizeSubTab(initialSubTab);
    if (ALLOWED_SUBTABS.includes(normalized) && canViewSub(normalized)) return normalized;
    return ALLOWED_SUBTABS.find(canViewSub) || "dashboard";
  });

  useEffect(() => {
    const normalized = normalizeSubTab(initialSubTab);
    if (ALLOWED_SUBTABS.includes(normalized) && canViewSub(normalized)) {
      setActiveSubTab(normalized);
    } else {
      const firstAllowed = ALLOWED_SUBTABS.find(canViewSub);
      if (firstAllowed) setActiveSubTab(firstAllowed);
    }
  }, [initialSubTab, permissions]);

  const changeSubTab = (subTab: string) => {
    const normalized = normalizeSubTab(subTab);
    if (!canViewSub(normalized)) return;
    setActiveSubTab(normalized);
    if (onSubTabChange) {
      onSubTabChange(normalized);
    }
  };

  // System Configurations
  const leaveTypesConfig: LeaveTypeConfig[] = useMemo(() => {
    if (companyConfig.leaveTypesConfig && companyConfig.leaveTypesConfig.length > 0) {
      return companyConfig.leaveTypesConfig;
    }
    return Object.entries(companyConfig.leaveAllocations || { "Annual Leave": 20, "Sick Leave": 12 }).map(
      ([name, count], index) => ({
        id: `LT00${index + 1}`,
        name,
        code: name.split(" ").map((w) => w[0]).join("").toUpperCase(),
        description: `Configured ${name} for Ethiopian Reinsurance S.C.`,
        annualEntitlement: count,
        isPaid: !name.toLowerCase().includes("unpaid"),
        accrualRule: "Annual",
        carryForwardEligible: name.toLowerCase().includes("annual"),
        maxCarryForwardDays: name.toLowerCase().includes("annual") ? 10 : 0,
        expirationPeriodMonths: 12,
        requiresSupportingDocument: name.toLowerCase().includes("sick") || name.toLowerCase().includes("maternity"),
        status: "Active",
      })
    );
  }, [companyConfig]);

  const leaveYearConfig: LeaveYearConfig = useMemo(
    () =>
      companyConfig.leaveYearConfig || {
        id: "LY2026",
        yearName: String(new Date().getFullYear()),
        startDate: `${new Date().getFullYear()}-01-01`,
        endDate: `${new Date().getFullYear()}-12-31`,
        isCustomYear: false,
        workingDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        status: "Active",
        processedYearEnd: false,
      },
    [companyConfig]
  );

  const activeLeaveYear = leaveYearConfig.yearName || String(new Date().getFullYear());
  const activeLeaveTypes = useMemo(() => leaveTypesConfig.filter((lt) => lt.status === "Active"), [leaveTypesConfig]);
  const holidayDates = useMemo(() => holidays.map((h) => h.date), [holidays]);

  const activeEmployees = useMemo(
    () =>
      employees.filter((e) => {
        if (e.isDeleted || e.status !== "Active") return false;
        if (isEmployeeRole) return e.employeeId === myEmpId;
        if (isDeptHead && managedDeptIds.length > 0) return managedDeptIds.includes(e.departmentId);
        return true;
      }),
    [employees, isEmployeeRole, myEmpId, isDeptHead, managedDeptIds]
  );

  const availableYears = useMemo(() => {
    const yearSet = new Set<string>([activeLeaveYear]);
    const numericActive = Number(activeLeaveYear);
    if (!Number.isNaN(numericActive)) {
      yearSet.add(String(numericActive - 1));
      yearSet.add(String(numericActive + 1));
    }
    leaves.forEach((l) => yearSet.add(inferLeaveYear(l)));
    leaveEntitlements.forEach((e) => e.leaveYear && yearSet.add(e.leaveYear));
    leaveCarryOvers.forEach((c) => {
      if (c.sourceLeaveYear) yearSet.add(c.sourceLeaveYear);
      if (c.destinationLeaveYear) yearSet.add(c.destinationLeaveYear);
    });
    leaveAdjustments.forEach((a) => a.leaveYear && yearSet.add(a.leaveYear));
    return Array.from(yearSet).sort((a, b) => b.localeCompare(a));
  }, [activeLeaveYear, leaves, leaveEntitlements, leaveCarryOvers, leaveAdjustments]);

  // Unified Balance Computation for Active Year & Selected Balance Year
  const [balanceYearFilter, setBalanceYearFilter] = useState<string>(activeLeaveYear);
  const [balanceSearchTerm, setBalanceSearchTerm] = useState<string>("");
  const [balanceDeptFilter, setBalanceDeptFilter] = useState<string>("");
  const [balanceTypeFilter, setBalanceTypeFilter] = useState<string>("");

  const computedBalances: EmployeeLeaveBalance[] = useMemo(() => {
    return computeAllEmployeeLeaveBalances({
      employees: activeEmployees,
      departments,
      leaveTypes: activeLeaveTypes,
      leaveYear: balanceYearFilter || activeLeaveYear,
      leaves,
      leaveEntitlements,
      leaveCarryOvers,
      leaveAdjustments,
    });
  }, [
    activeEmployees,
    departments,
    activeLeaveTypes,
    balanceYearFilter,
    activeLeaveYear,
    leaves,
    leaveEntitlements,
    leaveCarryOvers,
    leaveAdjustments,
  ]);

  const filteredBalances = useMemo(() => {
    return computedBalances.filter((b) => {
      if (balanceDeptFilter && b.departmentId !== balanceDeptFilter) return false;
      if (balanceTypeFilter && b.leaveTypeName !== balanceTypeFilter) return false;
      if (balanceSearchTerm.trim()) {
        const q = balanceSearchTerm.trim().toLowerCase();
        const matchEmp =
          (b.employeeName || "").toLowerCase().includes(q) ||
          b.employeeId.toLowerCase().includes(q);
        if (!matchEmp) return false;
      }
      return true;
    });
  }, [computedBalances, balanceDeptFilter, balanceTypeFilter, balanceSearchTerm]);

  // ==========================================
  // REGISTER LEAVE & EDIT MODAL STATE (HR/ADMIN ONLY)
  // ==========================================
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [selectedLeave, setSelectedLeave] = useState<LeaveRecord | null>(null);

  const todayIso = new Date().toISOString().split("T")[0];
  const [empIdInput, setEmpIdInput] = useState<string>(activeEmployees[0]?.employeeId || "");
  const [leaveType, setLeaveType] = useState<string>(activeLeaveTypes[0]?.name || "Annual Leave");
  const [leaveYearInput, setLeaveYearInput] = useState<string>(activeLeaveYear);
  const [startDate, setStartDate] = useState<string>(todayIso);
  const [endDate, setEndDate] = useState<string>(todayIso);
  const [isHalfDay, setIsHalfDay] = useState<boolean>(false);
  const [halfDayPeriod, setHalfDayPeriod] = useState<"Morning" | "Afternoon">("Morning");
  const [manualDaysOverride, setManualDaysOverride] = useState<boolean>(false);
  const [manualDaysCountInput, setManualDaysCountInput] = useState<string>("");
  const [daysOverrideReason, setDaysOverrideReason] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [remarks, setRemarks] = useState<string>("");
  const [approvalReference, setApprovalReference] = useState<string>("");
  const [docUrl, setDocUrl] = useState<string>("");
  const [docUploading, setDocUploading] = useState<boolean>(false);
  const [docUploadStatus, setDocUploadStatus] = useState<string>("");
  const [leaveStatus, setLeaveStatus] = useState<"Active" | "Completed" | "Cancelled">("Active");
  const [adminBypass, setAdminBypass] = useState<boolean>(false);

  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: React.ReactNode;
    confirmText: string;
    variant: "danger" | "warning" | "primary";
    onConfirm: () => void;
  } | null>(null);

  useEffect(() => {
    if (!empIdInput && activeEmployees.length > 0) {
      setEmpIdInput(activeEmployees[0].employeeId);
    }
  }, [activeEmployees, empIdInput]);

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const selectedEmployeeObj = useMemo(
    () => employees.find((e) => e.employeeId === empIdInput),
    [employees, empIdInput]
  );

  const selectedEmployeeDeptName = useMemo(() => {
    if (!selectedEmployeeObj) return "-";
    return (
      departments.find((d) => d.id === selectedEmployeeObj.departmentId)?.name ||
      selectedEmployeeObj.departmentId ||
      "-"
    );
  }, [selectedEmployeeObj, departments]);

  const selectedLeaveTypeConfig = useMemo(
    () => activeLeaveTypes.find((lt) => lt.name === leaveType),
    [activeLeaveTypes, leaveType]
  );

  const autoCalculatedWorkingDays = useMemo(
    () =>
      calculateWorkingDaysCount(
        startDate,
        endDate,
        holidayDates,
        leaveYearConfig.workingDays || ["Mon", "Tue", "Wed", "Thu", "Fri"],
        isHalfDay
      ),
    [startDate, endDate, holidayDates, leaveYearConfig, isHalfDay]
  );

  const effectiveDaysCount = useMemo(() => {
    if (isAdminUser && manualDaysOverride) {
      const parsed = Number(manualDaysCountInput);
      return Number.isNaN(parsed) ? 0 : parsed;
    }
    return autoCalculatedWorkingDays;
  }, [isAdminUser, manualDaysOverride, manualDaysCountInput, autoCalculatedWorkingDays]);

  const selectedEmployeeYearBalance = useMemo(() => {
    if (!empIdInput || !selectedLeaveTypeConfig) return null;
    return calculateEmployeeLeaveBalance(
      empIdInput,
      selectedLeaveTypeConfig,
      leaveYearInput || activeLeaveYear,
      leaves,
      0,
      0,
      {
        employee: selectedEmployeeObj,
        departmentName: selectedEmployeeDeptName,
        leaveEntitlements,
        leaveCarryOvers,
        leaveAdjustments,
      }
    );
  }, [
    empIdInput,
    selectedLeaveTypeConfig,
    leaveYearInput,
    activeLeaveYear,
    leaves,
    selectedEmployeeObj,
    selectedEmployeeDeptName,
    leaveEntitlements,
    leaveCarryOvers,
    leaveAdjustments,
  ]);

  const previewLeaveRefNo = useMemo(
    () => generateLeaveReferenceNumber(leaveYearInput || activeLeaveYear, leaves),
    [leaveYearInput, activeLeaveYear, leaves]
  );

  const handleLeaveDocUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError("");
    setDocUploadStatus("");
    const fileCheck = validateDocumentUpload(file, {
      maxSizeMB: 10,
      allowedExtensions: ["pdf", "png", "jpg", "jpeg", "webp", "doc", "docx"],
    });
    if (!fileCheck.valid) {
      const msg = fileCheck.error || "Invalid supporting document file.";
      setFormError(msg);
      setFieldErrors((prev) => ({ ...prev, supportingDocumentUrl: msg }));
      toast.showError(msg, "File Validation Error");
      e.target.value = "";
      return;
    }
    setDocUploading(true);
    try {
      const targetEmp = sanitizeEmployeeDocId(empIdInput || currentUser?.employeeId || "general");
      const uploaded = await uploadFileToStorage(`leave_documents/${targetEmp}`, file);
      setDocUrl(uploaded.url);
      clearFieldError("supportingDocumentUrl");
      setDocUploadStatus(`Uploaded '${file.name}' to Firebase Storage.`);
      toast.showSuccess(`Uploaded '${file.name}' successfully.`, "Document Uploaded");
    } catch (err: any) {
      const msg = err?.message || "Failed to upload supporting document to Firebase Storage.";
      setFormError(msg);
      toast.showError(msg, "Upload Failed");
    } finally {
      setDocUploading(false);
      e.target.value = "";
    }
  };

  const resetRegisterForm = () => {
    setSelectedLeave(null);
    setEmpIdInput(activeEmployees[0]?.employeeId || "");
    setLeaveType(activeLeaveTypes[0]?.name || "Annual Leave");
    setLeaveYearInput(activeLeaveYear);
    const today = new Date().toISOString().split("T")[0];
    setStartDate(today);
    setEndDate(today);
    setIsHalfDay(false);
    setHalfDayPeriod("Morning");
    setManualDaysOverride(false);
    setManualDaysCountInput("");
    setDaysOverrideReason("");
    setReason("");
    setRemarks("");
    setApprovalReference("");
    setDocUrl("");
    setDocUploadStatus("");
    setLeaveStatus("Active");
    setAdminBypass(false);
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});
  };

  const handleOpenRegisterTab = () => {
    if (!canRegisterLeave) return;
    resetRegisterForm();
    changeSubTab("register");
  };

  const handleOpenEditModal = (rec: LeaveRecord) => {
    if (!canModifyLeave) return;
    setSelectedLeave(rec);
    setEmpIdInput(rec.employeeId);
    setLeaveType(rec.leaveType);
    setLeaveYearInput(inferLeaveYear(rec));
    setStartDate(rec.startDate);
    setEndDate(rec.endDate);
    setIsHalfDay(Boolean(rec.isHalfDay));
    setHalfDayPeriod(rec.halfDayPeriod || "Morning");
    setManualDaysOverride(Boolean(rec.manualDaysOverride));
    setManualDaysCountInput(String(rec.daysCount ?? ""));
    setDaysOverrideReason(rec.daysOverrideReason || "");
    setReason(rec.reason || "");
    setRemarks(rec.remarks || "");
    setApprovalReference(rec.approvalReference || "");
    setDocUrl(rec.supportingDocumentUrl || "");
    setDocUploadStatus("");
    setLeaveStatus(rec.status);
    setAdminBypass(false);
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});
    setEditModalOpen(true);
  };

  const handleRegisterSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canRegisterLeave || isSubmitting) return;
    setFormError("");
    setFormSuccess("");

    const empObj = employees.find((emp) => emp.employeeId === empIdInput);
    const deptObj = empObj ? departments.find((d) => d.id === empObj.departmentId) : undefined;
    const targetTypeObj = activeLeaveTypes.find((t) => t.name === leaveType);
    const remainingForCheck = adminBypass
      ? undefined
      : selectedEmployeeYearBalance?.remainingBalance ?? targetTypeObj?.annualEntitlement;

    const validation = validateLeaveApplicationForm({
      employeeId: empIdInput,
      leaveType,
      leaveYear: leaveYearInput,
      startDate,
      endDate,
      daysCount: effectiveDaysCount,
      reason,
      supportingDocumentUrl: docUrl,
      leaveTypeConfig: targetTypeObj,
      remainingBalance: remainingForCheck,
      manualDaysOverride: isAdminUser && manualDaysOverride,
      daysOverrideReason,
      existingLeaves: leaves,
      mode: "add",
    });

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setFormError(validation.summaryMessage || "Please correct the highlighted fields.");
      focusFirstInvalidField(validation.errors, e.currentTarget);
      return;
    }

    if (!empObj || empObj.status !== "Active") {
      const msg = "Selected employee is inactive or invalid.";
      setFieldErrors({ employeeId: msg });
      setFormError(msg);
      focusFirstInvalidField({ employeeId: msg }, e.currentTarget);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    const now = new Date().toISOString().replace("T", " ").substring(0, 19);
    const refNo = generateLeaveReferenceNumber(leaveYearInput || activeLeaveYear, leaves);
    const newRec: LeaveRecord = {
      id: `LVE_${Date.now()}`,
      leaveRefNo: refNo,
      employeeId: empObj.employeeId,
      employeeName: empObj.fullName,
      employeeEmail: empObj.email,
      departmentId: empObj.departmentId,
      departmentName: deptObj?.name || empObj.departmentId,
      ownerUid: empObj.uid || undefined,
      leaveType,
      leaveYear: leaveYearInput || activeLeaveYear,
      startDate,
      endDate,
      daysCount: effectiveDaysCount,
      isHalfDay,
      halfDayPeriod: isHalfDay ? halfDayPeriod : undefined,
      manualDaysOverride: isAdminUser && manualDaysOverride ? true : undefined,
      daysOverrideReason: isAdminUser && manualDaysOverride ? daysOverrideReason.trim() : undefined,
      daysOverrideApprovedBy: isAdminUser && manualDaysOverride ? currentUser?.email : undefined,
      reason: reason.trim(),
      status: "Active",
      approvalStatus: "Approved",
      approvalReference: approvalReference.trim() || undefined,
      approvedBy: currentUser?.email || "hr@ethiopianre.com",
      approvedDate: now,
      remarks: remarks.trim() || reason.trim(),
      supportingDocumentUrl: docUrl.trim() || undefined,
      recordedBy: currentUser?.email || "hr@ethiopianre.com",
      createdDate: now,
      updatedDate: now,
    };

    const ok = onAddLeave(newRec);
    setIsSubmitting(false);
    if (ok) {
      toast.showSuccess(
        `Registered ${newRec.daysCount} day(s) of ${newRec.leaveType} (${refNo}) for ${empObj.fullName}.`,
        "Leave Registered"
      );
      onLogAction(
        "Leave",
        "Register Leave",
        refNo,
        `HR registered ${newRec.daysCount} day(s) of ${newRec.leaveType} for ${empObj.fullName} (${empObj.employeeId})`
      );
      resetRegisterForm();
      setFormSuccess(`Leave record ${refNo} registered and balances updated.`);
    } else {
      setFormError("Could not register leave record due to permission or connection error.");
    }
  };

  const handleEditSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canModifyLeave || isSubmitting || !selectedLeave) return;
    setFormError("");

    const empObj = employees.find((emp) => emp.employeeId === empIdInput);
    if (!empObj) {
      const msg = "Employee record does not exist.";
      setFieldErrors({ employeeId: msg });
      setFormError(msg);
      return;
    }

    const targetTypeObj = activeLeaveTypes.find((t) => t.name === leaveType);
    const currentRem = selectedEmployeeYearBalance?.remainingBalance ?? 0;
    const effectiveRemaining =
      selectedLeave.status !== "Cancelled" &&
      selectedLeave.leaveType === leaveType &&
      inferLeaveYear(selectedLeave) === (leaveYearInput || activeLeaveYear)
        ? currentRem + (selectedLeave.daysCount || 0)
        : currentRem;

    const validation = validateLeaveApplicationForm({
      recordId: selectedLeave.id,
      employeeId: empIdInput,
      leaveType,
      leaveYear: leaveYearInput,
      startDate,
      endDate,
      daysCount: effectiveDaysCount,
      reason,
      supportingDocumentUrl: docUrl,
      leaveTypeConfig: targetTypeObj,
      remainingBalance: leaveStatus === "Cancelled" || adminBypass ? undefined : effectiveRemaining,
      manualDaysOverride: isAdminUser && manualDaysOverride,
      daysOverrideReason,
      existingLeaves: leaves,
      mode: "edit",
    });

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setFormError(validation.summaryMessage || "Please correct the highlighted fields.");
      focusFirstInvalidField(validation.errors, e.currentTarget);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    const now = new Date().toISOString().replace("T", " ").substring(0, 19);
    const deptObj = departments.find((d) => d.id === empObj.departmentId);
    const updatedRec: LeaveRecord = {
      ...selectedLeave,
      leaveRefNo: selectedLeave.leaveRefNo || generateLeaveReferenceNumber(leaveYearInput || activeLeaveYear, leaves),
      employeeName: empObj.fullName,
      employeeEmail: empObj.email,
      departmentId: empObj.departmentId,
      departmentName: deptObj?.name || empObj.departmentId,
      leaveType,
      leaveYear: leaveYearInput || activeLeaveYear,
      startDate,
      endDate,
      daysCount: effectiveDaysCount,
      isHalfDay,
      halfDayPeriod: isHalfDay ? halfDayPeriod : undefined,
      manualDaysOverride: isAdminUser && manualDaysOverride ? true : undefined,
      daysOverrideReason: isAdminUser && manualDaysOverride ? daysOverrideReason.trim() : undefined,
      daysOverrideApprovedBy: isAdminUser && manualDaysOverride ? currentUser?.email : undefined,
      reason: reason.trim(),
      status: leaveStatus,
      approvalReference: approvalReference.trim() || undefined,
      remarks: remarks.trim() || reason.trim(),
      supportingDocumentUrl: docUrl.trim() || undefined,
      updatedDate: now,
    };

    onUpdateLeave(updatedRec);
    setIsSubmitting(false);
    toast.showSuccess(`Updated leave record for ${empObj.fullName}.`, "Leave Updated");
    onLogAction(
      "Leave",
      "Leave Updated",
      updatedRec.leaveRefNo || updatedRec.id,
      `Corrected ${leaveType} entry for ${empObj.fullName} (${empObj.employeeId})`
    );
    setEditModalOpen(false);
  };

  const handleCancelLeave = (rec: LeaveRecord) => {
    if (!canModifyLeave) return;
    setConfirmState({
      isOpen: true,
      title: "Cancel Leave Record",
      message: (
        <span>
          Cancel <strong>{rec.leaveType}</strong> ({rec.startDate} to {rec.endDate}) for{" "}
          <strong>{rec.employeeName || rec.employeeId}</strong>? Its {rec.daysCount} day(s) will be restored to the
          employee&apos;s available balance.
        </span>
      ),
      confirmText: "Yes, Cancel Leave",
      variant: "warning",
      onConfirm: () => {
        const updated: LeaveRecord = {
          ...rec,
          status: "Cancelled",
          updatedDate: new Date().toISOString().replace("T", " ").substring(0, 19),
        };
        onUpdateLeave(updated);
        onLogAction(
          "Leave",
          "Leave Cancelled",
          rec.leaveRefNo || rec.id,
          `Cancelled leave record (${rec.daysCount} d) for ${rec.employeeId}`
        );
        toast.showInfo(`Leave cancelled and ${rec.daysCount} day(s) restored.`, "Leave Cancelled");
        setConfirmState(null);
      },
    });
  };

  // ==========================================
  // LEAVE HISTORY & RECORD VERIFICATION STATE
  // ==========================================
  const [histSearchTerm, setHistSearchTerm] = useState("");
  const [histEmpIdFilter, setHistEmpIdFilter] = useState("");
  const [histDeptFilter, setHistDeptFilter] = useState("");
  const [histTypeFilter, setHistTypeFilter] = useState("");
  const [histYearFilter, setHistYearFilter] = useState("");
  const [histDateFrom, setHistDateFrom] = useState("");
  const [histDateTo, setHistDateTo] = useState("");
  const [histStatusFilter, setHistStatusFilter] = useState("");

  const filteredHistoryLeaves = useMemo(() => {
    return leaves
      .filter((l) => {
        if (l.isDeleted || !isRecordInScope(l.employeeId)) return false;
        const emp = employees.find((e) => e.employeeId === l.employeeId);
        if (histEmpIdFilter && l.employeeId !== histEmpIdFilter) return false;
        if (histDeptFilter && emp?.departmentId !== histDeptFilter) return false;
        if (histTypeFilter && l.leaveType !== histTypeFilter) return false;
        if (histYearFilter && inferLeaveYear(l) !== histYearFilter) return false;
        if (histStatusFilter && l.status !== histStatusFilter) return false;
        if (histDateFrom && l.endDate < histDateFrom) return false;
        if (histDateTo && l.startDate > histDateTo) return false;
        if (histSearchTerm.trim()) {
          const q = histSearchTerm.trim().toLowerCase();
          const match =
            (emp?.fullName || l.employeeName || "").toLowerCase().includes(q) ||
            l.employeeId.toLowerCase().includes(q) ||
            (l.leaveRefNo || l.id).toLowerCase().includes(q) ||
            (l.reason || "").toLowerCase().includes(q);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => (b.startDate || b.createdDate).localeCompare(a.startDate || a.createdDate));
  }, [
    leaves,
    employees,
    histEmpIdFilter,
    histDeptFilter,
    histTypeFilter,
    histYearFilter,
    histStatusFilter,
    histDateFrom,
    histDateTo,
    histSearchTerm,
    effectiveScope,
    managedDeptIds,
    myEmpId,
  ]);

  const verifyLeaveTransaction = (rec: LeaveRecord): { ok: boolean; label: string; detail: string } => {
    if (rec.status === "Cancelled") {
      return { ok: true, label: "Cancelled (Void)", detail: "Cancelled record — excluded from utilized leave." };
    }
    if (!rec.startDate || !rec.endDate || rec.endDate < rec.startDate || (rec.daysCount ?? 0) <= 0) {
      return { ok: false, label: "Date/Days Error", detail: "Invalid date range or zero/negative leave days." };
    }
    const overlaps = findOverlappingLeaves(rec.employeeId, rec.startDate, rec.endDate, leaves, rec.id);
    if (overlaps.length > 0) {
      return {
        ok: false,
        label: "Overlap Detected",
        detail: `Overlaps with ${overlaps[0].leaveRefNo || overlaps[0].id} (${overlaps[0].startDate}..${overlaps[0].endDate}).`,
      };
    }
    const ltObj = activeLeaveTypes.find((t) => t.name.toLowerCase() === rec.leaveType.toLowerCase());
    if (ltObj) {
      const emp = employees.find((e) => e.employeeId === rec.employeeId);
      const bal = calculateEmployeeLeaveBalance(rec.employeeId, ltObj, inferLeaveYear(rec), leaves, 0, 0, {
        employee: emp,
        leaveEntitlements,
        leaveCarryOvers,
        leaveAdjustments,
      });
      if (bal.remainingBalance < 0) {
        return {
          ok: false,
          label: "Negative Balance",
          detail: `Remaining ${ltObj.name} balance is ${bal.remainingBalance} d.`,
        };
      }
    }
    return { ok: true, label: "Verified", detail: "Balance, dates, and overlap checks passed." };
  };

  // ==========================================
  // CARRY-OVER MANAGEMENT STATE
  // ==========================================
  const defaultPrevYear = String((Number(activeLeaveYear) || new Date().getFullYear()) - 1);
  const [coSourceYear, setCoSourceYear] = useState<string>(defaultPrevYear);
  const [coDestYear, setCoDestYear] = useState<string>(activeLeaveYear);
  const [coDeptFilter, setCoDeptFilter] = useState<string>("");
  const [coModalOpen, setCoModalOpen] = useState<boolean>(false);
  const [coCandidate, setCoCandidate] = useState<CarryOverCandidate | null>(null);
  const [coAmountInput, setCoAmountInput] = useState<string>("0");
  const [coApprovalRefInput, setCoApprovalRefInput] = useState<string>("");
  const [coRemarksInput, setCoRemarksInput] = useState<string>("");
  const [coErrors, setCoErrors] = useState<Record<string, string>>({});
  const [coSaving, setCoSaving] = useState<boolean>(false);

  const carryOverCandidates = useMemo(() => {
    const list = computeCarryOverEligibility({
      employees: activeEmployees,
      departments,
      leaveTypes: activeLeaveTypes,
      sourceLeaveYear: coSourceYear,
      destinationLeaveYear: coDestYear,
      leaves,
      leaveEntitlements,
      leaveCarryOvers,
      leaveAdjustments,
    });
    return coDeptFilter ? list.filter((c) => c.departmentId === coDeptFilter) : list;
  }, [
    activeEmployees,
    departments,
    activeLeaveTypes,
    coSourceYear,
    coDestYear,
    leaves,
    leaveEntitlements,
    leaveCarryOvers,
    leaveAdjustments,
    coDeptFilter,
  ]);

  const carryOverEligibleRows = useMemo(
    () => carryOverCandidates.filter((c) => c.carryForwardEligible && (c.unusedPreviousBalance > 0 || c.alreadyRecorded)),
    [carryOverCandidates]
  );

  const recordedCarryOversForYear = useMemo(
    () =>
      leaveCarryOvers.filter(
        (c) =>
          c.status !== "Cancelled" &&
          isRecordInScope(c.employeeId) &&
          (!coDestYear || c.destinationLeaveYear === coDestYear)
      ),
    [leaveCarryOvers, coDestYear, effectiveScope, managedDeptIds, myEmpId]
  );

  const handleOpenCarryOverModal = (candidate: CarryOverCandidate) => {
    if (!canManageCarryOver) return;
    setCoCandidate(candidate);
    setCoAmountInput(String(candidate.eligibleCarryOver));
    setCoApprovalRefInput("");
    setCoRemarksInput("");
    setCoErrors({});
    setCoModalOpen(true);
  };

  const handleSubmitSingleCarryOver = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canManageCarryOver || !coCandidate || coSaving) return;

    const amount = Number(coAmountInput);
    const validation = validateCarryOverForm({
      employeeId: coCandidate.employeeId,
      leaveTypeId: coCandidate.leaveTypeId,
      sourceLeaveYear: coCandidate.sourceLeaveYear,
      destinationLeaveYear: coCandidate.destinationLeaveYear,
      carryOverAmount: amount,
      unusedPreviousBalance: coCandidate.unusedPreviousBalance,
      maxPolicyLimit: coCandidate.maxPolicyLimit,
      carryForwardEligible: coCandidate.carryForwardEligible,
      isDuplicate: coCandidate.alreadyRecorded,
    });

    if (!validation.valid) {
      setCoErrors(validation.errors);
      return;
    }

    const empObj = employees.find((emp) => emp.employeeId === coCandidate.employeeId);
    const now = new Date().toISOString().replace("T", " ").substring(0, 19);
    const record: LeaveCarryOverRecord = {
      id: `CO_${sanitizeEmployeeDocId(coCandidate.employeeId)}_${coCandidate.leaveTypeId}_${coCandidate.sourceLeaveYear}_${coCandidate.destinationLeaveYear}`,
      employeeId: coCandidate.employeeId,
      employeeName: coCandidate.employeeName,
      employeeEmail: empObj?.email,
      departmentId: coCandidate.departmentId,
      departmentName: coCandidate.departmentName,
      ownerUid: empObj?.uid || undefined,
      leaveTypeId: coCandidate.leaveTypeId,
      leaveTypeName: coCandidate.leaveTypeName,
      sourceLeaveYear: coCandidate.sourceLeaveYear,
      destinationLeaveYear: coCandidate.destinationLeaveYear,
      unusedPreviousBalance: coCandidate.unusedPreviousBalance,
      maxPolicyLimit: coCandidate.maxPolicyLimit,
      carryOverAmount: amount,
      expiredAmount: Math.max(0, Number((coCandidate.unusedPreviousBalance - amount).toFixed(2))),
      expirationDate: coCandidate.expirationDate,
      approvalReference: coApprovalRefInput.trim() || undefined,
      status: "Approved",
      recordedDate: now,
      recordedBy: currentUser?.email || "hr@ethiopianre.com",
      remarks: coRemarksInput.trim() || undefined,
    };

    if (!onSaveCarryOver) return;
    setCoSaving(true);
    const res = await onSaveCarryOver(record);
    setCoSaving(false);
    if (res.ok) {
      toast.showSuccess(
        `Approved ${amount} day(s) carry-over for ${coCandidate.employeeName} (${coCandidate.sourceLeaveYear} → ${coCandidate.destinationLeaveYear}).`,
        "Carry-Over Recorded"
      );
      onLogAction("Leave Carry-Over", "Approve Carry-Over", record.id, `${amount} d carried over for ${record.employeeId}`);
      setCoModalOpen(false);
    } else {
      setCoErrors({ coAmount: res.error || "Failed to save carry-over record." });
      toast.showError(res.error || "Failed to record carry-over.", "Carry-Over Error");
    }
  };

  const handleBatchProcessCarryOvers = () => {
    if (!canManageCarryOver || !onBatchSaveCarryOvers) return;
    const eligiblePending = carryOverCandidates.filter(
      (c) => c.carryForwardEligible && !c.alreadyRecorded && c.eligibleCarryOver > 0
    );
    if (eligiblePending.length === 0) {
      toast.showInfo("No unrecorded eligible carry-over balances found for this year transition.", "Nothing to Process");
      return;
    }

    setConfirmState({
      isOpen: true,
      title: "Batch Approve & Record Carry-Over",
      message: (
        <span>
          Record eligible carry-over balances for <strong>{eligiblePending.length}</strong> employee leave record(s) from{" "}
          <strong>{coSourceYear}</strong> into <strong>{coDestYear}</strong>? Duplicate transitions will be skipped
          automatically.
        </span>
      ),
      confirmText: `Process ${eligiblePending.length} Record(s)`,
      variant: "primary",
      onConfirm: async () => {
        const now = new Date().toISOString().replace("T", " ").substring(0, 19);
        const batch: LeaveCarryOverRecord[] = eligiblePending.map((c) => {
          const empObj = employees.find((emp) => emp.employeeId === c.employeeId);
          return {
            id: `CO_${sanitizeEmployeeDocId(c.employeeId)}_${c.leaveTypeId}_${c.sourceLeaveYear}_${c.destinationLeaveYear}`,
            employeeId: c.employeeId,
            employeeName: c.employeeName,
            employeeEmail: empObj?.email,
            departmentId: c.departmentId,
            departmentName: c.departmentName,
            ownerUid: empObj?.uid || undefined,
            leaveTypeId: c.leaveTypeId,
            leaveTypeName: c.leaveTypeName,
            sourceLeaveYear: c.sourceLeaveYear,
            destinationLeaveYear: c.destinationLeaveYear,
            unusedPreviousBalance: c.unusedPreviousBalance,
            maxPolicyLimit: c.maxPolicyLimit,
            carryOverAmount: c.eligibleCarryOver,
            expiredAmount: c.expiredAmount,
            expirationDate: c.expirationDate,
            approvalReference: `BATCH-${coSourceYear}-${coDestYear}`,
            status: "Approved",
            recordedDate: now,
            recordedBy: currentUser?.email || "hr@ethiopianre.com",
            remarks: `Batch carry-over from ${coSourceYear} to ${coDestYear}`,
          };
        });
        setConfirmState(null);
        const res = await onBatchSaveCarryOvers(batch, coSourceYear, coDestYear);
        if (res.ok) {
          toast.showSuccess(
            `Processed ${batch.length} carry-over record(s) into ${coDestYear}.`,
            "Carry-Over Batch Completed"
          );
        } else {
          toast.showError(res.error || "Batch carry-over processing failed.", "Carry-Over Error");
        }
      },
    });
  };

  // ==========================================
  // LEAVE ADJUSTMENTS STATE (5 TYPES)
  // ==========================================
  const [adjEmpId, setAdjEmpId] = useState<string>(activeEmployees[0]?.employeeId || "");
  const [adjLeaveType, setAdjLeaveType] = useState<string>(activeLeaveTypes[0]?.name || "Annual Leave");
  const [adjLeaveYear, setAdjLeaveYear] = useState<string>(activeLeaveYear);
  const [adjType, setAdjType] = useState<LeaveAdjustmentType>("Credit");
  const [adjAmount, setAdjAmount] = useState<string>("");
  const [adjReason, setAdjReason] = useState<string>("");
  const [adjRefDoc, setAdjRefDoc] = useState<string>("");
  const [adjErrors, setAdjErrors] = useState<Record<string, string>>({});
  const [adjSubmitting, setAdjSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!adjEmpId && activeEmployees.length > 0) {
      setAdjEmpId(activeEmployees[0].employeeId);
    }
  }, [activeEmployees, adjEmpId]);

  const clearAdjError = (key: string) => {
    setAdjErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleOpenAdjustmentShortcut = (empId?: string, typeName?: string, year?: string) => {
    setAdjEmpId(empId || activeEmployees[0]?.employeeId || "");
    setAdjLeaveType(typeName || activeLeaveTypes[0]?.name || "Annual Leave");
    setAdjLeaveYear(year || balanceYearFilter || activeLeaveYear);
    setAdjType("Credit");
    setAdjAmount("");
    setAdjReason("");
    setAdjRefDoc("");
    setAdjErrors({});
    changeSubTab("adjustments");
  };

  const adjCurrentBalance = useMemo(() => {
    if (!adjEmpId) return 0;
    const lt = activeLeaveTypes.find((t) => t.name === adjLeaveType) || activeLeaveTypes[0];
    if (!lt) return 0;
    const emp = employees.find((e) => e.employeeId === adjEmpId);
    return calculateEmployeeLeaveBalance(adjEmpId, lt, adjLeaveYear || activeLeaveYear, leaves, 0, 0, {
      employee: emp,
      leaveEntitlements,
      leaveCarryOvers,
      leaveAdjustments,
    }).remainingBalance;
  }, [adjEmpId, adjLeaveType, adjLeaveYear, activeLeaveYear, activeLeaveTypes, employees, leaves, leaveEntitlements, leaveCarryOvers, leaveAdjustments]);

  const handleSubmitAdjustment = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canAdjustBalance || adjSubmitting) return;

    const matchedType = activeLeaveTypes.find((t) => t.name === adjLeaveType);
    const targetTypeId = matchedType ? matchedType.id : "LT001";

    const validation = validateLeaveAdjustmentForm({
      employeeId: adjEmpId,
      leaveTypeId: adjLeaveType,
      leaveYear: adjLeaveYear,
      adjustmentType: adjType,
      amount: String(adjAmount),
      reason: adjReason,
      currentRemaining: adjCurrentBalance,
    });

    if (!validation.valid) {
      setAdjErrors(validation.errors);
      focusFirstInvalidField(validation.errors, e.currentTarget);
      return;
    }

    const numericAmount = Number(adjAmount);
    const isDebit = adjType === "Debit" || adjType === "Expiry / Forfeiture";
    const signedDelta = isDebit ? -Math.abs(numericAmount) : numericAmount;
    const newRem = Number((adjCurrentBalance + signedDelta).toFixed(2));
    const empObj = employees.find((emp) => emp.employeeId === adjEmpId);
    const now = new Date().toISOString().replace("T", " ").substring(0, 19);

    const newAdj: LeaveBalanceAdjustment = {
      id: `ADJ_${Date.now()}`,
      employeeId: adjEmpId,
      employeeName: empObj?.fullName || adjEmpId,
      employeeEmail: empObj?.email,
      ownerUid: empObj?.uid || undefined,
      leaveTypeId: targetTypeId,
      leaveTypeName: adjLeaveType,
      leaveYear: adjLeaveYear || activeLeaveYear,
      adjustmentType: adjType,
      amount: Math.abs(numericAmount) * (adjType === "Correction" && numericAmount < 0 ? -1 : 1),
      previousRemaining: adjCurrentBalance,
      newRemaining: newRem,
      reason: adjReason.trim(),
      referenceDocument: adjRefDoc.trim() || undefined,
      performedBy: currentUser?.email || "hr@ethiopianre.com",
      recordedBy: currentUser?.email || "hr@ethiopianre.com",
      dateRecorded: now.split(" ")[0],
      timestamp: now,
    };

    if (!onSaveAdjustment) return;
    setAdjSubmitting(true);
    const res = await onSaveAdjustment(newAdj);
    setAdjSubmitting(false);

    if (res.ok) {
      toast.showSuccess(
        `Recorded ${adjType} adjustment (${signedDelta > 0 ? "+" : ""}${signedDelta} d) for ${empObj?.fullName || adjEmpId}.`,
        "Adjustment Saved"
      );
      onLogAction(
        "Leave",
        "Balance Adjustment",
        adjEmpId,
        `${adjType} adjustment of ${signedDelta} d on ${adjLeaveType} (${newAdj.leaveYear}). Reason: ${adjReason}`
      );
      setAdjAmount("");
      setAdjReason("");
      setAdjRefDoc("");
      setAdjErrors({});
    } else {
      toast.showError(res.error || "Failed to save leave balance adjustment.", "Adjustment Error");
    }
  };

  // ==========================================
  // LEAVE BALANCE RECONCILIATION STATE
  // ==========================================
  const [reconYear, setReconYear] = useState<string>(activeLeaveYear);
  const [reconRunning, setReconRunning] = useState<boolean>(false);

  const reconciliationResult = useMemo(() => {
    return reconcileEmployeeLeaveBalances({
      employees: activeEmployees,
      departments,
      leaveTypes: activeLeaveTypes,
      leaveYear: reconYear || activeLeaveYear,
      leaves,
      leaveEntitlements,
      leaveCarryOvers,
      leaveAdjustments,
      storedBalances: leaveBalances,
    });
  }, [
    activeEmployees,
    departments,
    activeLeaveTypes,
    reconYear,
    activeLeaveYear,
    leaves,
    leaveEntitlements,
    leaveCarryOvers,
    leaveAdjustments,
    leaveBalances,
  ]);

  const handleRunRecalculation = async () => {
    if (!canReconcile || !onRecalculateBalances || reconRunning) return;
    setReconRunning(true);
    const res = await onRecalculateBalances(reconYear || activeLeaveYear);
    setReconRunning(false);
    if (res.ok) {
      toast.showSuccess(
        `Recalculated ${res.updatedCount} leave balance(s) and initialized ${res.createdEntitlements} entitlement record(s) for ${reconYear}.`,
        "Balances Recalculated"
      );
    } else {
      toast.showError(res.error || "Failed to recalculate leave balances.", "Recalculation Error");
    }
  };

  // ==========================================
  // LEAVE CONFIGURATION MODALS & STATES
  // ==========================================
  const [typeModalOpen, setTypeModalOpen] = useState(false);
  const [editingType, setEditingType] = useState<LeaveTypeConfig | null>(null);

  const [ltName, setLtName] = useState("");
  const [ltCode, setLtCode] = useState("");
  const [ltDesc, setLtDesc] = useState("");
  const [ltEntitlement, setLtEntitlement] = useState(30);
  const [ltPaid, setLtPaid] = useState(true);
  const [ltAccrual, setLtAccrual] = useState<"Annual" | "Monthly" | "Immediate">("Annual");
  const [ltCarryEligible, setLtCarryEligible] = useState(true);
  const [ltMaxCarry, setLtMaxCarry] = useState(10);
  const [ltExpMonths, setLtExpMonths] = useState(12);
  const [ltRequiresDoc, setLtRequiresDoc] = useState(false);
  const [ltStatus, setLtStatus] = useState<"Active" | "Inactive">("Active");
  const [ltErrors, setLtErrors] = useState<Record<string, string>>({});

  const clearLtError = (key: string) => {
    setLtErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleOpenTypeModal = (typeObj?: LeaveTypeConfig) => {
    setLtErrors({});
    if (typeObj) {
      setEditingType(typeObj);
      setLtName(typeObj.name);
      setLtCode(typeObj.code);
      setLtDesc(typeObj.description);
      setLtEntitlement(typeObj.annualEntitlement);
      setLtPaid(typeObj.isPaid);
      setLtAccrual(typeObj.accrualRule);
      setLtCarryEligible(typeObj.carryForwardEligible);
      setLtMaxCarry(typeObj.maxCarryForwardDays);
      setLtExpMonths(typeObj.expirationPeriodMonths);
      setLtRequiresDoc(typeObj.requiresSupportingDocument);
      setLtStatus(typeObj.status);
    } else {
      setEditingType(null);
      setLtName("");
      setLtCode("");
      setLtDesc("");
      setLtEntitlement(15);
      setLtPaid(true);
      setLtAccrual("Annual");
      setLtCarryEligible(false);
      setLtMaxCarry(0);
      setLtExpMonths(12);
      setLtRequiresDoc(false);
      setLtStatus("Active");
    }
    setTypeModalOpen(true);
  };

  const handleSaveTypeConfig = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canEditConfig) return;
    const validation = validateLeaveTypeForm(
      {
        id: editingType?.id,
        name: ltName,
        code: ltCode,
        annualEntitlement: Number(ltEntitlement),
        maxCarryForwardDays: ltCarryEligible ? Number(ltMaxCarry) : 0,
        expirationPeriodMonths: Number(ltExpMonths),
      },
      leaveTypesConfig,
      editingType ? "edit" : "add"
    );

    if (!validation.valid) {
      setLtErrors(validation.errors);
      focusFirstInvalidField(validation.errors, e.currentTarget);
      return;
    }

    const updatedTypes = [...leaveTypesConfig];
    if (editingType) {
      const idx = updatedTypes.findIndex((t) => t.id === editingType.id);
      if (idx !== -1) {
        updatedTypes[idx] = {
          ...editingType,
          name: ltName.trim(),
          code: ltCode.trim().toUpperCase(),
          description: ltDesc.trim(),
          annualEntitlement: Number(ltEntitlement),
          isPaid: ltPaid,
          accrualRule: ltAccrual,
          carryForwardEligible: ltCarryEligible,
          maxCarryForwardDays: ltCarryEligible ? Number(ltMaxCarry) : 0,
          expirationPeriodMonths: Number(ltExpMonths),
          requiresSupportingDocument: ltRequiresDoc,
          status: ltStatus,
        };
      }
    } else {
      updatedTypes.push({
        id: `LT_${Date.now()}`,
        name: ltName.trim(),
        code: ltCode.trim().toUpperCase(),
        description: ltDesc.trim(),
        annualEntitlement: Number(ltEntitlement),
        isPaid: ltPaid,
        accrualRule: ltAccrual,
        carryForwardEligible: ltCarryEligible,
        maxCarryForwardDays: ltCarryEligible ? Number(ltMaxCarry) : 0,
        expirationPeriodMonths: Number(ltExpMonths),
        requiresSupportingDocument: ltRequiresDoc,
        status: ltStatus,
      });
    }

    const newAllocations = { ...companyConfig.leaveAllocations };
    updatedTypes.forEach((t) => {
      newAllocations[t.name] = t.annualEntitlement;
    });

    onUpdateConfig({
      ...companyConfig,
      leaveAllocations: newAllocations,
      leaveTypesConfig: updatedTypes,
    });
    onLogAction("LeaveConfig", editingType ? "Update Leave Type" : "Create Leave Type", ltName, "Updated leave type rules");
    toast.showSuccess(`Leave policy "${ltName.trim()}" saved.`, "Policy Updated");
    setTypeModalOpen(false);
  };

  // Leave Year & Working Days Form
  const [lyYearName, setLyYearName] = useState(leaveYearConfig.yearName);
  const [lyStart, setLyStart] = useState(leaveYearConfig.startDate);
  const [lyEnd, setLyEnd] = useState(leaveYearConfig.endDate);
  const [lyWorkingDays, setLyWorkingDays] = useState<string[]>(
    leaveYearConfig.workingDays || ["Mon", "Tue", "Wed", "Thu", "Fri"]
  );
  const [lyErrors, setLyErrors] = useState<Record<string, string>>({});

  const clearLyError = (key: string) => {
    setLyErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSaveYearConfig = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canEditConfig) return;
    const validation = validateLeaveYearForm({
      yearName: lyYearName,
      startDate: lyStart,
      endDate: lyEnd,
      workingDays: lyWorkingDays,
    });
    if (!validation.valid) {
      setLyErrors(validation.errors);
      focusFirstInvalidField(validation.errors, e.currentTarget);
      toast.showWarning(validation.summaryMessage || "Check leave year configuration.", "Validation Error");
      return;
    }
    setLyErrors({});

    onUpdateConfig({
      ...companyConfig,
      leaveYearConfig: {
        ...leaveYearConfig,
        yearName: lyYearName.trim(),
        startDate: lyStart,
        endDate: lyEnd,
        workingDays: lyWorkingDays,
      },
    });
    onLogAction(
      "LeaveConfig",
      "Update Leave Year Policy",
      lyYearName,
      `Updated leave year schedule to ${lyStart} -> ${lyEnd} (${lyWorkingDays.join(",")})`
    );
    toast.showSuccess("Leave Year & Working Day configuration saved!", "Schedule Policy Saved");
  };

  // ==========================================
  // CALENDAR STATE
  // ==========================================
  const [calMonth, setCalMonth] = useState<number>(new Date().getMonth());
  const [calYear, setCalYear] = useState<number>(Number(activeLeaveYear) || new Date().getFullYear());
  const [calDeptFilter, setCalDeptFilter] = useState("");

  const daysInMonth = useMemo(() => new Date(calYear, calMonth + 1, 0).getDate(), [calYear, calMonth]);
  const monthName = useMemo(
    () => new Date(calYear, calMonth, 1).toLocaleString("default", { month: "long" }),
    [calYear, calMonth]
  );

  const calOverlaps = useMemo(() => {
    const activeLeaves = leaves.filter((l) => !l.isDeleted && l.status === "Active" && isRecordInScope(l.employeeId));
    const deptGrouped: { [dateStr: string]: { [deptId: string]: number } } = {};

    activeLeaves.forEach((l) => {
      const emp = employees.find((e) => e.employeeId === l.employeeId);
      if (!emp) return;
      const deptId = emp.departmentId;
      const curr = new Date(`${l.startDate}T00:00:00Z`);
      const end = new Date(`${l.endDate}T00:00:00Z`);
      while (curr <= end) {
        const dStr = curr.toISOString().split("T")[0];
        if (!deptGrouped[dStr]) deptGrouped[dStr] = {};
        deptGrouped[dStr][deptId] = (deptGrouped[dStr][deptId] || 0) + 1;
        curr.setUTCDate(curr.getUTCDate() + 1);
      }
    });

    const collisionDates: { date: string; deptName: string; count: number }[] = [];
    Object.entries(deptGrouped).forEach(([dStr, deptCounts]) => {
      Object.entries(deptCounts).forEach(([deptId, count]) => {
        if (count > 1) {
          const dObj = departments.find((d) => d.id === deptId);
          collisionDates.push({ date: dStr, deptName: dObj ? dObj.name : deptId, count });
        }
      });
    });

    return collisionDates;
  }, [leaves, employees, departments, effectiveScope, managedDeptIds, myEmpId]);

  // ==========================================
  // UNIFIED MULTI-YEAR CSV IMPORT STATE
  // ==========================================
  const [csvFileName, setCsvFileName] = useState<string>("");
  const [csvHeaderErrors, setCsvHeaderErrors] = useState<string[]>([]);
  const [csvParsedRows, setCsvParsedRows] = useState<ParsedLeaveCsvRow[]>([]);
  const [openingInterpretation, setOpeningInterpretation] =
    useState<OpeningBalanceInterpretation>("excludes_carry_over");
  const [skipExistingRecords, setSkipExistingRecords] = useState<boolean>(true);
  const [csvPreviewEmpFilter, setCsvPreviewEmpFilter] = useState<string>("");
  const [csvPreviewTypeFilter, setCsvPreviewTypeFilter] = useState<string>("");
  const [csvPreviewYearFilter, setCsvPreviewYearFilter] = useState<string>("");
  const [csvPreviewStatusFilter, setCsvPreviewStatusFilter] = useState<string>("all");
  const [csvImporting, setCsvImporting] = useState<boolean>(false);
  const [csvImportResultMsg, setCsvImportResultMsg] = useState<string>("");

  const csvValidation = useMemo(() => {
    if (csvParsedRows.length === 0) {
      return {
        validatedRows: [] as ValidatedLeaveCsvRow[],
        summary: {
          totalRows: 0,
          validCount: 0,
          invalidCount: 0,
          duplicateCount: 0,
          existingCount: 0,
          readyCount: 0,
          yearsCovered: [] as string[],
        } as LeaveCsvValidationSummary,
      };
    }
    return validateUnifiedLeaveCsvRows({
      parsedRows: csvParsedRows,
      employees,
      departments,
      leaveTypes: leaveTypesConfig,
      leaves,
      existingEntitlements: leaveEntitlements,
      existingCarryOvers: leaveCarryOvers,
      existingAdjustments: leaveAdjustments,
      openingBalanceInterpretation: openingInterpretation,
    });
  }, [
    csvParsedRows,
    employees,
    departments,
    leaveTypesConfig,
    leaves,
    leaveEntitlements,
    leaveCarryOvers,
    leaveAdjustments,
    openingInterpretation,
  ]);

  const filteredCsvPreviewRows = useMemo(() => {
    return csvValidation.validatedRows.filter((r) => {
      if (csvPreviewStatusFilter !== "all" && r.status !== csvPreviewStatusFilter) return false;
      if (csvPreviewTypeFilter && r.leaveTypeName !== csvPreviewTypeFilter) return false;
      if (csvPreviewYearFilter && r.leaveYear !== csvPreviewYearFilter) return false;
      if (csvPreviewEmpFilter.trim()) {
        const q = csvPreviewEmpFilter.trim().toLowerCase();
        if (
          !r.employeeId.toLowerCase().includes(q) &&
          !(r.employeeName || "").toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    csvValidation.validatedRows,
    csvPreviewStatusFilter,
    csvPreviewTypeFilter,
    csvPreviewYearFilter,
    csvPreviewEmpFilter,
  ]);

  const triggerUtf8CsvDownload = (csvContent: string, filename: string) => {
    const blob = new Blob(["\uFEFF", csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadUnifiedTemplate = () => {
    triggerUtf8CsvDownload(generateUnifiedLeaveCsvTemplate(), "ethiore_leave_unified_template.csv");
  };

  const handleDownloadSampleMultiYearCsv = () => {
    triggerUtf8CsvDownload(
      generateUnifiedLeaveSampleCsv(employees, departments, activeLeaveTypes),
      "ethiore_leave_sample_multi_year.csv"
    );
  };

  const handleDownloadErrorReportCsv = () => {
    const errorCsv = generateLeaveCsvErrorReport(csvValidation.validatedRows);
    triggerUtf8CsvDownload(errorCsv, "ethiore_leave_import_errors.csv");
  };

  const handleLeaveCsvFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setCsvImportResultMsg("");
    setCsvFileName(file.name);
    try {
      const text = await file.text();
      const parsed = parseLeaveCsvText(text);
      setCsvHeaderErrors(parsed.headerErrors);
      setCsvParsedRows(parsed.rows);
      setCsvPreviewEmpFilter("");
      setCsvPreviewTypeFilter("");
      setCsvPreviewYearFilter("");
      setCsvPreviewStatusFilter("all");
      if (parsed.headerErrors.length > 0) {
        toast.showWarning(parsed.headerErrors[0], "CSV Header Validation");
      } else {
        toast.showSuccess(
          `Parsed ${parsed.rows.length} row(s) from "${file.name}". Review validation preview before importing.`,
          "CSV Uploaded"
        );
      }
    } catch (err: any) {
      setCsvHeaderErrors([err?.message || "Failed to read uploaded CSV file."]);
      setCsvParsedRows([]);
      toast.showError("Unable to read the selected CSV file.", "File Read Error");
    }
  };

  const handleClearCsvImport = () => {
    setCsvFileName("");
    setCsvHeaderErrors([]);
    setCsvParsedRows([]);
    setCsvPreviewEmpFilter("");
    setCsvPreviewTypeFilter("");
    setCsvPreviewYearFilter("");
    setCsvPreviewStatusFilter("all");
    setCsvImportResultMsg("");
  };

  const handleConfirmCsvImport = async () => {
    if (!canImportLeave || !onExecuteLeaveCsvImport || csvImporting) return;
    if (csvHeaderErrors.length > 0 || csvParsedRows.length === 0) {
      toast.showWarning("Please upload a valid unified leave CSV file first.", "Nothing to Import");
      return;
    }

    const plan = buildLeaveImportCommitPlan({
      filename: csvFileName || "leave_import.csv",
      validatedRows: csvValidation.validatedRows,
      summary: csvValidation.summary,
      openingBalanceInterpretation: openingInterpretation,
      skipExistingRecords,
      employees,
      departments,
      leaveTypes: leaveTypesConfig,
      leaves,
      existingEntitlements: leaveEntitlements,
      existingCarryOvers: leaveCarryOvers,
      existingAdjustments: leaveAdjustments,
      actorId: currentUser?.id || "",
      actorEmail: currentUser?.email || "HR",
      actorRole: currentUser?.role || "HR Officer",
    });

    if (plan.entitlements.length === 0) {
      toast.showWarning(
        "No eligible rows are ready to import. Resolve validation errors or uncheck Skip Existing Records.",
        "No Rows Selected"
      );
      return;
    }

    setCsvImporting(true);
    const res = await onExecuteLeaveCsvImport(plan);
    setCsvImporting(false);

    if (res.ok) {
      const msg = `Imported ${plan.summary.importedNew} new and updated ${plan.summary.updatedExisting} existing leave record(s) (${plan.summary.skipped} skipped) across year(s): ${plan.summary.yearsCovered.join(", ")}.`;
      setCsvImportResultMsg(msg);
      toast.showSuccess(msg, "Leave CSV Import Complete");
    } else {
      toast.showError(res.error || "Failed to persist CSV leave import to Firestore.", "Import Error");
    }
  };

  // ==========================================
  // REPORTS STATE (9 COMPREHENSIVE REPORTS)
  // ==========================================
  type LeaveReportKind =
    | "balance"
    | "taken"
    | "carry_over"
    | "history"
    | "reconciliation"
    | "expiration"
    | "department"
    | "multi_year"
    | "import_history";

  const [reportType, setReportType] = useState<LeaveReportKind>("balance");
  const [reportYearFilter, setReportYearFilter] = useState<string>(activeLeaveYear);
  const [reportDeptFilter, setReportDeptFilter] = useState<string>("");
  const [reportEmpFilter, setReportEmpFilter] = useState<string>("");
  const [reportTypeFilter, setReportTypeFilter] = useState<string>("");

  const leaveReportTitleMap: Record<LeaveReportKind, string> = {
    balance: "Employee Leave Balance Report",
    taken: "Annual Leave Taken Report",
    carry_over: "Leave Carry-Over Report",
    history: "Leave Transaction History Report",
    reconciliation: "Leave Balance Reconciliation Report",
    expiration: "Leave Expiry & Forfeiture Report",
    department: "Department Leave Summary Report",
    multi_year: "Multi-Year Leave Balance Report",
    import_history: "CSV Import History Report",
  };

  const reportEmployees = useMemo(
    () =>
      activeEmployees.filter((e) => {
        if (reportDeptFilter && e.departmentId !== reportDeptFilter) return false;
        if (reportEmpFilter && e.employeeId !== reportEmpFilter) return false;
        return true;
      }),
    [activeEmployees, reportDeptFilter, reportEmpFilter]
  );

  const reportLeaveTypes = useMemo(
    () => activeLeaveTypes.filter((t) => (!reportTypeFilter ? true : t.name === reportTypeFilter)),
    [activeLeaveTypes, reportTypeFilter]
  );

  const effectiveSingleReportYear =
    reportYearFilter && reportYearFilter !== "ALL" ? reportYearFilter : activeLeaveYear;

  const reportBalances = useMemo(
    () =>
      computeAllEmployeeLeaveBalances({
        employees: reportEmployees,
        departments,
        leaveTypes: reportLeaveTypes,
        leaveYear: effectiveSingleReportYear,
        leaves,
        leaveEntitlements,
        leaveCarryOvers,
        leaveAdjustments,
      }),
    [
      reportEmployees,
      departments,
      reportLeaveTypes,
      effectiveSingleReportYear,
      leaves,
      leaveEntitlements,
      leaveCarryOvers,
      leaveAdjustments,
    ]
  );

  const multiYearReportRows = useMemo(() => {
    const yearsToInclude =
      reportYearFilter === "ALL"
        ? [...availableYears].sort((a, b) => a.localeCompare(b))
        : [effectiveSingleReportYear];
    const rows: EmployeeLeaveBalance[] = [];
    yearsToInclude.forEach((yr) => {
      const yearBalances = computeAllEmployeeLeaveBalances({
        employees: reportEmployees,
        departments,
        leaveTypes: reportLeaveTypes,
        leaveYear: yr,
        leaves,
        leaveEntitlements,
        leaveCarryOvers,
        leaveAdjustments,
        referenceDate: Number(yr) < new Date().getUTCFullYear() ? `${yr}-12-31` : undefined,
      });
      rows.push(...yearBalances);
    });
    return rows.sort(
      (a, b) =>
        a.employeeId.localeCompare(b.employeeId) ||
        a.leaveTypeName.localeCompare(b.leaveTypeName) ||
        a.leaveYear.localeCompare(b.leaveYear)
    );
  }, [
    reportYearFilter,
    availableYears,
    effectiveSingleReportYear,
    reportEmployees,
    departments,
    reportLeaveTypes,
    leaves,
    leaveEntitlements,
    leaveCarryOvers,
    leaveAdjustments,
  ]);

  const reportImportLogs = useMemo(() => {
    return leaveImportLogs
      .filter((log) => {
        if (reportYearFilter && reportYearFilter !== "ALL") {
          return (log.yearsCovered || []).includes(reportYearFilter);
        }
        return true;
      })
      .sort((a, b) => (b.importedDate || "").localeCompare(a.importedDate || ""));
  }, [leaveImportLogs, reportYearFilter]);

  const reportHistoryLeaves = useMemo(
    () =>
      leaves
        .filter((l) => {
          if (l.isDeleted || !isRecordInScope(l.employeeId)) return false;
          const emp = employees.find((e) => e.employeeId === l.employeeId);
          if (reportEmpFilter && l.employeeId !== reportEmpFilter) return false;
          if (reportDeptFilter && emp?.departmentId !== reportDeptFilter) return false;
          if (reportTypeFilter && l.leaveType !== reportTypeFilter) return false;
          if (reportYearFilter && reportYearFilter !== "ALL" && inferLeaveYear(l) !== reportYearFilter) return false;
          return true;
        })
        .sort((a, b) => (b.startDate || b.createdDate).localeCompare(a.startDate || a.createdDate)),
    [leaves, employees, reportEmpFilter, reportDeptFilter, reportTypeFilter, reportYearFilter, effectiveScope, managedDeptIds, myEmpId]
  );

  const reportCarryOverRows = useMemo(() => {
    const destY = effectiveSingleReportYear;
    const srcY = String((Number(destY) || new Date().getFullYear()) - 1);
    return computeCarryOverEligibility({
      employees: reportEmployees,
      departments,
      leaveTypes: reportLeaveTypes,
      sourceLeaveYear: srcY,
      destinationLeaveYear: destY,
      leaves,
      leaveEntitlements,
      leaveCarryOvers,
      leaveAdjustments,
    }).filter((c) => c.carryForwardEligible || c.alreadyRecorded);
  }, [reportEmployees, departments, reportLeaveTypes, effectiveSingleReportYear, leaves, leaveEntitlements, leaveCarryOvers, leaveAdjustments]);

  const reportReconciliation = useMemo(
    () =>
      reconcileEmployeeLeaveBalances({
        employees: reportEmployees,
        departments,
        leaveTypes: reportLeaveTypes,
        leaveYear: effectiveSingleReportYear,
        leaves,
        leaveEntitlements,
        leaveCarryOvers,
        leaveAdjustments,
        storedBalances: leaveBalances,
      }),
    [
      reportEmployees,
      departments,
      reportLeaveTypes,
      effectiveSingleReportYear,
      leaves,
      leaveEntitlements,
      leaveCarryOvers,
      leaveAdjustments,
      leaveBalances,
    ]
  );

  const departmentLeaveSummary = useMemo(() => {
    const visibleDepts = reportDeptFilter ? departments.filter((d) => d.id === reportDeptFilter) : departments;
    return visibleDepts.map((dept) => {
      const deptEmps = activeEmployees.filter((e) => e.departmentId === dept.id);
      const empSet = new Set(deptEmps.map((e) => e.employeeId));
      const deptLeaves = reportHistoryLeaves.filter((l) => empSet.has(l.employeeId));
      const workingDays = deptLeaves.reduce((s, l) => (l.status !== "Cancelled" ? s + l.daysCount : s), 0);
      return {
        code: dept.code,
        name: dept.name,
        staffCount: deptEmps.length,
        totalTransactions: deptLeaves.length,
        activeCount: deptLeaves.filter((l) => l.status === "Active").length,
        completedCount: deptLeaves.filter((l) => l.status === "Completed").length,
        workingDays,
      };
    });
  }, [departments, reportDeptFilter, activeEmployees, reportHistoryLeaves]);

  const buildLeaveReportPayload = (): ReportExportPayload => {
    const deptLabel = departments.find((d) => d.id === reportDeptFilter)?.name || "All Departments";
    const empLabel = reportEmpFilter
      ? employees.find((e) => e.employeeId === reportEmpFilter)?.fullName || reportEmpFilter
      : "All Employees";
    const periodLabel =
      reportYearFilter === "ALL" ? "All Leave Years (Multi-Year)" : `Leave Year ${effectiveSingleReportYear}`;
    const generatedAt = formatReportDateTime();

    if (reportType === "balance") {
      return {
        reportTitle: leaveReportTitleMap.balance,
        filePrefix: "Leave_Balance_Report",
        reportSubtitle: `${empLabel} • ${reportTypeFilter || "All Leave Types"}`,
        reportingPeriod: periodLabel,
        departmentOrUnit: deptLabel,
        generatedAt,
        generatedBy: currentUser?.fullName || currentUser?.email,
        orientation: "landscape",
        summaryMetrics: [
          { label: "Balance Rows", value: `${reportBalances.length}` },
          { label: "Total Available", value: `${reportBalances.reduce((s, b) => s + (b.totalAvailableLeave || 0), 0)} d` },
          { label: "Total Taken", value: `${reportBalances.reduce((s, b) => s + b.leaveUtilized, 0)} d` },
          { label: "Total Remaining", value: `${reportBalances.reduce((s, b) => s + b.remainingBalance, 0)} d` },
        ],
        columns: [
          { header: "Employee ID" },
          { header: "Employee Name" },
          { header: "Department" },
          { header: "Leave Type" },
          { header: "Leave Year", align: "center" },
          { header: "Opening", align: "center" },
          { header: "Entitlement", align: "center" },
          { header: "Carry-Over", align: "center" },
          { header: "Credits", align: "center" },
          { header: "Total Available", align: "center" },
          { header: "Taken", align: "center" },
          { header: "Adjustments", align: "center" },
          { header: "Remaining", align: "center" },
        ],
        rows: reportBalances.map((b) => [
          b.employeeId,
          b.employeeName || b.employeeId,
          b.departmentName || "-",
          b.leaveTypeName,
          b.leaveYear,
          `${b.openingBalance} d`,
          `${b.annualEntitlement} d`,
          `${b.carriedForwardBalance} d`,
          `${b.additionalCredits || 0} d`,
          `${b.totalAvailableLeave ?? 0} d`,
          `${b.leaveUtilized} d`,
          `${b.leaveAdjustments || 0} d`,
          `${b.remainingBalance} d`,
        ]),
      };
    }

    if (reportType === "taken") {
      return {
        reportTitle: leaveReportTitleMap.taken,
        filePrefix: "Annual_Leave_Taken_Report",
        reportSubtitle: `${empLabel} • ${reportTypeFilter || "All Leave Types"}`,
        reportingPeriod: periodLabel,
        departmentOrUnit: deptLabel,
        generatedAt,
        generatedBy: currentUser?.fullName || currentUser?.email,
        orientation: "landscape",
        columns: [
          { header: "Employee ID" },
          { header: "Employee Name" },
          { header: "Department" },
          { header: "Leave Type" },
          { header: "Leave Year", align: "center" },
          { header: "Total Available", align: "center" },
          { header: "Leave Taken", align: "center" },
          { header: "Remaining Balance", align: "center" },
        ],
        rows: reportBalances.map((b) => [
          b.employeeId,
          b.employeeName || b.employeeId,
          b.departmentName || "-",
          b.leaveTypeName,
          b.leaveYear,
          `${b.totalAvailableLeave ?? 0} d`,
          `${b.leaveUtilized} d`,
          `${b.remainingBalance} d`,
        ]),
      };
    }

    if (reportType === "carry_over") {
      return {
        reportTitle: leaveReportTitleMap.carry_over,
        filePrefix: "Leave_Carry_Over_Report",
        reportingPeriod: periodLabel,
        departmentOrUnit: deptLabel,
        generatedAt,
        generatedBy: currentUser?.fullName || currentUser?.email,
        orientation: "landscape",
        columns: [
          { header: "Employee ID" },
          { header: "Employee Name" },
          { header: "Department" },
          { header: "Leave Type" },
          { header: "Source -> Dest", align: "center" },
          { header: "Unused Prev", align: "center" },
          { header: "Policy Cap", align: "center" },
          { header: "Carry-Over", align: "center" },
          { header: "Expired", align: "center" },
          { header: "Status", align: "center" },
        ],
        rows: reportCarryOverRows.map((c) => [
          c.employeeId,
          c.employeeName,
          c.departmentName,
          c.leaveTypeName,
          `${c.sourceLeaveYear} -> ${c.destinationLeaveYear}`,
          `${c.unusedPreviousBalance} d`,
          `${c.maxPolicyLimit} d`,
          `${c.existingCarryOverRecord?.carryOverAmount ?? c.eligibleCarryOver} d`,
          `${c.existingCarryOverRecord?.expiredAmount ?? c.expiredAmount} d`,
          c.alreadyRecorded ? "Recorded" : "Eligible (Pending)",
        ]),
      };
    }

    if (reportType === "reconciliation") {
      return {
        reportTitle: leaveReportTitleMap.reconciliation,
        filePrefix: "Leave_Reconciliation_Report",
        reportingPeriod: periodLabel,
        departmentOrUnit: deptLabel,
        generatedAt,
        generatedBy: currentUser?.fullName || currentUser?.email,
        orientation: "landscape",
        columns: [
          { header: "Severity", align: "center" },
          { header: "Issue Type" },
          { header: "Employee ID" },
          { header: "Employee Name" },
          { header: "Leave Type" },
          { header: "Description" },
          { header: "Expected" },
          { header: "Actual" },
        ],
        rows: reportReconciliation.issues.map((i) => [
          i.severity,
          i.issueType,
          i.employeeId,
          i.employeeName,
          i.leaveTypeName,
          i.description,
          String(i.expectedValue ?? "-"),
          String(i.actualValue ?? "-"),
        ]),
      };
    }

    if (reportType === "expiration") {
      return {
        reportTitle: leaveReportTitleMap.expiration,
        filePrefix: "Leave_Expiry_Report",
        reportingPeriod: periodLabel,
        departmentOrUnit: deptLabel,
        generatedAt,
        generatedBy: currentUser?.fullName || currentUser?.email,
        orientation: "landscape",
        columns: [
          { header: "Employee ID" },
          { header: "Employee Name" },
          { header: "Department" },
          { header: "Leave Type" },
          { header: "Carry-Over", align: "center" },
          { header: "Expiry Date", align: "center" },
          { header: "Expired / Forfeited", align: "center" },
          { header: "Expiring Unused", align: "center" },
        ],
        rows: reportBalances.map((b) => [
          b.employeeId,
          b.employeeName || b.employeeId,
          b.departmentName || "-",
          b.leaveTypeName,
          `${b.carriedForwardBalance} d`,
          b.expirationDate || "No Expiry",
          `${b.expiredLeave} d`,
          `${b.upcomingExpiringDays || 0} d`,
        ]),
      };
    }

    if (reportType === "department") {
      return {
        reportTitle: leaveReportTitleMap.department,
        filePrefix: "Department_Leave_Summary",
        reportingPeriod: periodLabel,
        departmentOrUnit: deptLabel,
        generatedAt,
        generatedBy: currentUser?.fullName || currentUser?.email,
        orientation: "portrait",
        columns: [
          { header: "Dept Code" },
          { header: "Department Name" },
          { header: "Staff", align: "center" },
          { header: "Transactions", align: "center" },
          { header: "Active", align: "center" },
          { header: "Completed", align: "center" },
          { header: "Total Days Taken", align: "center" },
        ],
        rows: departmentLeaveSummary.map((d) => [
          d.code,
          d.name,
          d.staffCount,
          d.totalTransactions,
          d.activeCount,
          d.completedCount,
          `${d.workingDays} d`,
        ]),
      };
    }

    if (reportType === "multi_year") {
      return {
        reportTitle: leaveReportTitleMap.multi_year,
        filePrefix: "Multi_Year_Leave_Balance_Report",
        reportSubtitle: `${empLabel} • ${reportTypeFilter || "All Leave Types"}`,
        reportingPeriod: periodLabel,
        departmentOrUnit: deptLabel,
        generatedAt,
        generatedBy: currentUser?.fullName || currentUser?.email,
        orientation: "landscape",
        summaryMetrics: [
          { label: "Records", value: `${multiYearReportRows.length}` },
          { label: "Total Available", value: `${multiYearReportRows.reduce((s, b) => s + (b.totalAvailableLeave || 0), 0)} d` },
          { label: "Total Taken", value: `${multiYearReportRows.reduce((s, b) => s + b.leaveUtilized, 0)} d` },
          { label: "Total Remaining", value: `${multiYearReportRows.reduce((s, b) => s + b.remainingBalance, 0)} d` },
        ],
        columns: [
          { header: "Employee ID" },
          { header: "Employee Name" },
          { header: "Department" },
          { header: "Leave Type" },
          { header: "Leave Year", align: "center" },
          { header: "Opening", align: "center" },
          { header: "Entitlement", align: "center" },
          { header: "Carry-Over", align: "center" },
          { header: "Credits", align: "center" },
          { header: "Total Available", align: "center" },
          { header: "Taken", align: "center" },
          { header: "Adjustments", align: "center" },
          { header: "Remaining", align: "center" },
        ],
        rows: multiYearReportRows.map((b) => [
          b.employeeId,
          b.employeeName || b.employeeId,
          b.departmentName || "-",
          b.leaveTypeName,
          b.leaveYear,
          `${b.openingBalance} d`,
          `${b.annualEntitlement} d`,
          `${b.carriedForwardBalance} d`,
          `${b.additionalCredits || 0} d`,
          `${b.totalAvailableLeave ?? 0} d`,
          `${b.leaveUtilized} d`,
          `${b.leaveAdjustments || 0} d`,
          `${b.remainingBalance} d`,
        ]),
      };
    }

    if (reportType === "import_history") {
      return {
        reportTitle: leaveReportTitleMap.import_history,
        filePrefix: "Leave_CSV_Import_History_Report",
        reportingPeriod: periodLabel,
        departmentOrUnit: "Corporate HR Ledger",
        generatedAt,
        generatedBy: currentUser?.fullName || currentUser?.email,
        orientation: "landscape",
        summaryMetrics: [
          { label: "Import Batches", value: `${reportImportLogs.length}` },
          { label: "Records Created", value: `${reportImportLogs.reduce((s, l) => s + (l.successfulRecords || 0), 0)}` },
          { label: "Records Updated", value: `${reportImportLogs.reduce((s, l) => s + (l.updatedRecords || 0), 0)}` },
        ],
        columns: [
          { header: "Batch ID" },
          { header: "Filename" },
          { header: "Imported By" },
          { header: "Date / Time" },
          { header: "Opening Mode" },
          { header: "Years Covered" },
          { header: "Created", align: "center" },
          { header: "Updated", align: "center" },
          { header: "Skipped", align: "center" },
          { header: "Invalid", align: "center" },
          { header: "Status", align: "center" },
        ],
        rows: reportImportLogs.map((l) => [
          l.importBatchId,
          l.filename,
          l.importedBy,
          l.importedDate,
          l.openingBalanceInterpretation === "includes_carry_over" ? "Includes Carry-Over" : "Excludes Carry-Over",
          (l.yearsCovered || []).join(", ") || "-",
          l.successfulRecords,
          l.updatedRecords,
          l.skippedRecords,
          l.invalidRecords,
          l.status,
        ]),
      };
    }

    // history
    const totalDays = reportHistoryLeaves.reduce((s, l) => (l.status !== "Cancelled" ? s + l.daysCount : s), 0);
    return {
      reportTitle: leaveReportTitleMap.history,
      filePrefix: "Leave_Transaction_History",
      reportingPeriod: periodLabel,
      departmentOrUnit: deptLabel,
      generatedAt,
      generatedBy: currentUser?.fullName || currentUser?.email,
      orientation: "landscape",
      summaryMetrics: [
        { label: "Transactions", value: `${reportHistoryLeaves.length}` },
        { label: "Active Days Taken", value: `${totalDays} d` },
      ],
      columns: [
        { header: "Leave Ref #" },
        { header: "Employee ID" },
        { header: "Employee Name" },
        { header: "Leave Type" },
        { header: "Start Date" },
        { header: "End Date" },
        { header: "Days", align: "center" },
        { header: "Recorded By" },
        { header: "Status", align: "center" },
      ],
      rows: reportHistoryLeaves.map((l) => {
        const empName = employees.find((e) => e.employeeId === l.employeeId)?.fullName || l.employeeName || l.employeeId;
        return [
          l.leaveRefNo || l.id,
          l.employeeId,
          empName,
          l.leaveType,
          l.startDate,
          l.endDate,
          `${l.daysCount} d`,
          l.recordedBy,
          l.status,
        ];
      }),
    };
  };

  const handleExportReportCSV = () => {
    const payload = buildLeaveReportPayload();
    const escapeCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const headerLine = payload.columns.map((c) => escapeCell(c.header)).join(",");
    const bodyLines = payload.rows.map((r) => r.map(escapeCell).join(","));
    const csvStr = `${[headerLine, ...bodyLines].join("\r\n")}\r\n`;
    const yrSuffix = reportYearFilter === "ALL" ? "all_years" : reportYearFilter || activeLeaveYear;
    triggerUtf8CsvDownload(csvStr, `ethiore_leave_${reportType}_${yrSuffix}.csv`);
  };

  const visibleSubTabButtons = ALLOWED_SUBTABS.filter(canViewSub);

  return (
    <div className="space-y-6">
      {/* Top Banner Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="p-1.5 bg-amber-50 rounded-lg border border-amber-200 text-amber-600">
                <CalendarDays className="h-5 w-5" />
              </span>
              <h1 className="text-lg font-bold text-slate-800 tracking-tight">Corporate Leave Management System</h1>
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-primary-custom text-accent-custom uppercase tracking-wider">
                FY {activeLeaveYear}
              </span>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-1">
              HR-controlled leave registration, unified entitlement &amp; carry-over ledger, balance adjustments, reconciliation, and compliance reporting.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!canRegisterLeave && !canModifyLeave && (
              <span className="bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[10px] uppercase px-2.5 py-1 rounded-full flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-amber-600" />
                <span>Read-Only Mode</span>
              </span>
            )}
            {canManageCarryOver && canViewSub("carry_over") && (
              <button
                type="button"
                onClick={() => changeSubTab("carry_over")}
                className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-900 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 shadow-2xs"
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                <span>Carry-Over</span>
              </button>
            )}
            {canRegisterLeave && (
              <button
                type="button"
                onClick={handleOpenRegisterTab}
                className="px-3.5 py-1.5 bg-primary-custom hover:opacity-95 text-white text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 shadow-2xs"
              >
                <Plus className="h-3.5 w-3.5 text-accent-custom" />
                <span>Register Leave</span>
              </button>
            )}
          </div>
        </div>

        {/* Submenu Navigation Strip */}
        <div className="flex flex-wrap gap-1.5 pt-3 border-t border-slate-100">
          {visibleSubTabButtons.map((subId) => (
            <button
              key={subId}
              type="button"
              onClick={() => changeSubTab(subId)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === subId
                  ? "bg-primary-custom text-white shadow-2xs"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200"
              }`}
            >
              {SUBTAB_META[subId]?.label || subId}
            </button>
          ))}
        </div>
      </div>

      {/* ========================================== */}
      {/* SUBMENU 1: LEAVE DASHBOARD                 */}
      {/* ========================================== */}
      {activeSubTab === "dashboard" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Active Leaves Today</p>
                <p className="text-xl font-extrabold text-slate-800 mt-1">
                  {
                    leaves.filter((l) => {
                      const today = new Date().toISOString().split("T")[0];
                      return (
                        !l.isDeleted &&
                        l.status === "Active" &&
                        l.startDate <= today &&
                        l.endDate >= today &&
                        isRecordInScope(l.employeeId)
                      );
                    }).length
                  }{" "}
                  Personnel
                </p>
              </div>
              <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl">
                <UserCheck className="h-5 w-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Leave Taken ({activeLeaveYear})</p>
                <p className="text-xl font-extrabold text-slate-800 mt-1">
                  {computedBalances.reduce((s, b) => s + b.leaveUtilized, 0)} Days
                </p>
              </div>
              <div className="p-3 bg-sky-50 text-sky-600 rounded-xl">
                <Clock className="h-5 w-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Approved Carry-Over</p>
                <p className="text-xl font-extrabold text-slate-800 mt-1">
                  {computedBalances.reduce((s, b) => s + b.carriedForwardBalance, 0)} Days
                </p>
              </div>
              <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
                <Award className="h-5 w-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Reconciliation Alerts</p>
                <p className="text-xl font-extrabold text-slate-800 mt-1">
                  {reconciliationResult.issues.length} Issue(s)
                </p>
              </div>
              <div className="p-3 bg-amber-50 text-amber-600 rounded-xl">
                <Scale className="h-5 w-5" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="p-4 border-b bg-slate-50 flex items-center justify-between">
                <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-emerald-600" /> Recent Registered Leave Roster
                </h3>
                <button
                  type="button"
                  onClick={() => changeSubTab("history")}
                  className="text-xs font-bold text-sky-600 hover:underline flex items-center gap-1"
                >
                  View Leave History <ChevronRight className="h-3 w-3" />
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50/50 text-[10px] font-bold text-slate-400 uppercase border-b">
                      <th className="p-3">Ref #</th>
                      <th className="p-3">Employee</th>
                      <th className="p-3">Department</th>
                      <th className="p-3">Leave Type</th>
                      <th className="p-3">Date Range</th>
                      <th className="p-3 text-center">Days</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {leaves.filter((l) => !l.isDeleted && l.status === "Active" && isRecordInScope(l.employeeId)).length ===
                    0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-slate-400 font-medium">
                          No active leave records registered.
                        </td>
                      </tr>
                    ) : (
                      leaves
                        .filter((l) => !l.isDeleted && l.status === "Active" && isRecordInScope(l.employeeId))
                        .slice(0, 6)
                        .map((l) => {
                          const emp = employees.find((e) => e.employeeId === l.employeeId);
                          const dept = emp ? departments.find((d) => d.id === emp.departmentId) : null;
                          return (
                            <tr key={l.id} className="hover:bg-slate-50/50">
                              <td className="p-3 font-mono font-bold text-[#002B5B]">{l.leaveRefNo || l.id}</td>
                              <td className="p-3">
                                <span className="font-bold text-slate-800 block">{emp?.fullName || l.employeeId}</span>
                                <span className="text-[10px] text-primary-custom font-semibold">{l.employeeId}</span>
                              </td>
                              <td className="p-3 font-semibold text-slate-500 uppercase">{dept?.code || "N/A"}</td>
                              <td className="p-3 font-bold text-sky-600 text-[10px] uppercase">{l.leaveType}</td>
                              <td className="p-3 text-slate-600">
                                {l.startDate} to {l.endDate}
                              </td>
                              <td className="p-3 text-center font-bold text-slate-800">{l.daysCount} d</td>
                            </tr>
                          );
                        })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-2xs p-5 space-y-4">
              <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <Layers className="h-4 w-4 text-amber-500" /> Policy Utilization ({activeLeaveYear})
              </h3>
              <div className="space-y-3">
                {activeLeaveTypes.map((lt) => {
                  const used = computedBalances
                    .filter((b) => b.leaveTypeName === lt.name)
                    .reduce((s, b) => s + b.leaveUtilized, 0);
                  const avail = computedBalances
                    .filter((b) => b.leaveTypeName === lt.name)
                    .reduce((s, b) => s + (b.totalAvailableLeave ?? lt.annualEntitlement), 0);
                  const pct = Math.min(100, Math.round((used / (avail || 1)) * 100));
                  return (
                    <div key={lt.id} className="space-y-1">
                      <div className="flex justify-between text-[11px] font-bold">
                        <span className="text-slate-700">
                          {lt.name} ({lt.code})
                        </span>
                        <span className="text-slate-500">{used} / {avail} d</span>
                      </div>
                      <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            pct > 80 ? "bg-rose-500" : pct > 50 ? "bg-amber-500" : "bg-sky-500"
                          }`}
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 2: REGISTER LEAVE (HR / ADMIN)     */}
      {/* ========================================== */}
      {activeSubTab === "register" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-in fade-in duration-200">
          {!canRegisterLeave ? (
            <div className="lg:col-span-12 bg-rose-50 border border-rose-200 rounded-xl p-6 flex items-center gap-3 text-rose-800">
              <Lock className="h-5 w-5 shrink-0" />
              <div className="text-xs font-semibold">
                Only HR Officers and Administrators are authorized to register employee leave transactions.
              </div>
            </div>
          ) : (
            <>
              <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-5 shadow-2xs">
                <div className="flex items-center justify-between border-b pb-3">
                  <div>
                    <h2 className="text-sm font-extrabold text-slate-800">Register Employee Leave</h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Record HR-approved leave taken by an employee; working days exclude company weekends &amp; public holidays.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 font-mono text-xs font-bold text-[#002B5B]">
                    {previewLeaveRefNo}
                  </span>
                </div>

                <form noValidate onSubmit={handleRegisterSubmit} className="space-y-4">
                  <ValidationSummary errors={fieldErrors} message={formError} />
                  {formSuccess && (
                    <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span>{formSuccess}</span>
                    </div>
                  )}

                  {/* Employee Selection + Auto-Populated Metadata */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1 sm:col-span-1">
                      <label className="block text-xs font-bold text-slate-700">Employee ID *</label>
                      <select
                        data-field="employeeId"
                        value={empIdInput}
                        onChange={(e) => {
                          setEmpIdInput(e.target.value);
                          clearFieldError("employeeId");
                          clearFieldError("startDate");
                          clearFieldError("daysCount");
                        }}
                        className={fieldInputClass(
                          Boolean(fieldErrors.employeeId),
                          "w-full px-3 py-2 border rounded-lg text-xs font-bold bg-white"
                        )}
                      >
                        <option value="">-- Select Employee --</option>
                        {activeEmployees.map((emp) => (
                          <option key={emp.employeeId} value={emp.employeeId}>
                            {emp.employeeId} — {emp.fullName}
                          </option>
                        ))}
                      </select>
                      <FormFieldError error={fieldErrors.employeeId} />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">Employee Name</label>
                      <input
                        type="text"
                        readOnly
                        value={selectedEmployeeObj?.fullName || "-"}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-bold bg-slate-50 text-slate-700"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">Department</label>
                      <input
                        type="text"
                        readOnly
                        value={selectedEmployeeDeptName}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-bold bg-slate-50 text-slate-700"
                      />
                    </div>
                  </div>

                  {/* Leave Type, Leave Year, Approval Ref */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">Leave Type *</label>
                      <select
                        data-field="leaveType"
                        value={leaveType}
                        onChange={(e) => {
                          setLeaveType(e.target.value);
                          clearFieldError("leaveType");
                          clearFieldError("daysCount");
                          clearFieldError("supportingDocumentUrl");
                        }}
                        className={fieldInputClass(
                          Boolean(fieldErrors.leaveType),
                          "w-full px-3 py-2 border rounded-lg text-xs font-bold bg-white"
                        )}
                      >
                        {activeLeaveTypes.map((lt) => (
                          <option key={lt.id} value={lt.name}>
                            {lt.name}
                          </option>
                        ))}
                      </select>
                      <FormFieldError error={fieldErrors.leaveType} />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">Leave Year *</label>
                      <select
                        data-field="leaveYear"
                        value={leaveYearInput}
                        onChange={(e) => {
                          setLeaveYearInput(e.target.value);
                          clearFieldError("leaveYear");
                        }}
                        className={fieldInputClass(
                          Boolean(fieldErrors.leaveYear),
                          "w-full px-3 py-2 border rounded-lg text-xs font-bold bg-white"
                        )}
                      >
                        {availableYears.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                      <FormFieldError error={fieldErrors.leaveYear} />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">Approval Reference (Optional)</label>
                      <input
                        type="text"
                        value={approvalReference}
                        onChange={(e) => setApprovalReference(e.target.value)}
                        placeholder="e.g. Memo #HR-2026-041"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold"
                      />
                    </div>
                  </div>

                  {/* Start Date, End Date, Half-Day, Days Count */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">Leave Start Date *</label>
                      <input
                        type="date"
                        data-field="startDate"
                        value={startDate}
                        onChange={(e) => {
                          setStartDate(e.target.value);
                          if (isHalfDay) setEndDate(e.target.value);
                          clearFieldError("startDate");
                          clearFieldError("endDate");
                          clearFieldError("daysCount");
                        }}
                        className={fieldInputClass(
                          Boolean(fieldErrors.startDate),
                          "w-full px-3 py-2 border rounded-lg text-xs font-bold"
                        )}
                      />
                      <FormFieldError error={fieldErrors.startDate} />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">Leave End Date *</label>
                      <input
                        type="date"
                        data-field="endDate"
                        value={endDate}
                        disabled={isHalfDay}
                        onChange={(e) => {
                          setEndDate(e.target.value);
                          clearFieldError("endDate");
                          clearFieldError("startDate");
                          clearFieldError("daysCount");
                        }}
                        className={fieldInputClass(
                          Boolean(fieldErrors.endDate),
                          "w-full px-3 py-2 border rounded-lg text-xs font-bold disabled:bg-slate-100"
                        )}
                      />
                      <FormFieldError error={fieldErrors.endDate} />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">Number of Leave Days *</label>
                      <input
                        type="number"
                        step="0.5"
                        data-field="daysCount"
                        value={isAdminUser && manualDaysOverride ? manualDaysCountInput : effectiveDaysCount}
                        readOnly={!(isAdminUser && manualDaysOverride)}
                        onChange={(e) => {
                          setManualDaysCountInput(e.target.value);
                          clearFieldError("daysCount");
                        }}
                        className={fieldInputClass(
                          Boolean(fieldErrors.daysCount),
                          "w-full px-3 py-2 border rounded-lg text-xs font-black read-only:bg-slate-50 text-[#002B5B]"
                        )}
                      />
                      <FormFieldError error={fieldErrors.daysCount} />
                    </div>
                  </div>

                  {/* Half-Day + Admin Override Controls */}
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={isHalfDay}
                            onChange={(e) => {
                              setIsHalfDay(e.target.checked);
                              if (e.target.checked && startDate) setEndDate(startDate);
                              clearFieldError("daysCount");
                            }}
                          />
                          <span>Half-Day Leave (0.5 day)</span>
                        </label>
                        {isHalfDay && (
                          <select
                            value={halfDayPeriod}
                            onChange={(e) => setHalfDayPeriod(e.target.value as "Morning" | "Afternoon")}
                            className="px-2 py-1 border rounded text-xs font-bold bg-white"
                          >
                            <option value="Morning">Morning</option>
                            <option value="Afternoon">Afternoon</option>
                          </select>
                        )}
                      </div>
                      <span className="text-[11px] font-semibold text-slate-500">
                        Auto-calculated excluding ({(leaveYearConfig.workingDays || []).join(", ")}) non-working days &amp; {holidays.length} holidays
                      </span>
                    </div>

                    {isAdminUser && (
                      <div className="pt-2 border-t border-slate-200 space-y-2">
                        <label className="flex items-center gap-2 font-bold text-amber-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={manualDaysOverride}
                            onChange={(e) => {
                              setManualDaysOverride(e.target.checked);
                              if (e.target.checked) setManualDaysCountInput(String(autoCalculatedWorkingDays));
                              clearFieldError("daysOverrideReason");
                            }}
                          />
                          <span>Admin Override: Manually adjust number of leave days</span>
                        </label>
                        {manualDaysOverride && (
                          <div>
                            <input
                              type="text"
                              data-field="daysOverrideReason"
                              value={daysOverrideReason}
                              onChange={(e) => {
                                setDaysOverrideReason(e.target.value);
                                clearFieldError("daysOverrideReason");
                              }}
                              placeholder="Mandatory Admin justification for manual days override..."
                              className={fieldInputClass(
                                Boolean(fieldErrors.daysOverrideReason),
                                "w-full px-3 py-1.5 border rounded-lg text-xs bg-white"
                              )}
                            />
                            <FormFieldError error={fieldErrors.daysOverrideReason} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Reason / Remarks */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">Reason / Leave Purpose *</label>
                      <textarea
                        rows={2}
                        data-field="reason"
                        value={reason}
                        onChange={(e) => {
                          setReason(e.target.value);
                          clearFieldError("reason");
                        }}
                        placeholder="Reason documented on leave approval..."
                        className={fieldInputClass(Boolean(fieldErrors.reason), "w-full px-3 py-2 border rounded-lg text-xs")}
                      />
                      <FormFieldError error={fieldErrors.reason} />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-slate-700">HR Remarks (Optional)</label>
                      <textarea
                        rows={2}
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        placeholder="Additional HR verification notes..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                  </div>

                  {/* Supporting Document Upload */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700">
                      Supporting Document {selectedLeaveTypeConfig?.requiresSupportingDocument ? "*" : "(Optional)"}
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="url"
                        data-field="supportingDocumentUrl"
                        value={docUrl}
                        onChange={(e) => {
                          setDocUrl(e.target.value);
                          clearFieldError("supportingDocumentUrl");
                        }}
                        placeholder="https://... or upload supporting file to Firebase Storage"
                        className={fieldInputClass(
                          Boolean(fieldErrors.supportingDocumentUrl),
                          "flex-1 px-3 py-2 border rounded-lg text-xs"
                        )}
                      />
                      <label className="px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0">
                        {docUploading ? (
                          <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary-custom" />
                        ) : (
                          <Upload className="h-3.5 w-3.5 text-primary-custom" />
                        )}
                        <span>{docUploading ? "Uploading..." : "Upload File"}</span>
                        <input
                          type="file"
                          accept="image/*,.pdf,.doc,.docx"
                          onChange={handleLeaveDocUpload}
                          disabled={docUploading}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <FormFieldError error={fieldErrors.supportingDocumentUrl} />
                    {docUploadStatus && <p className="text-[11px] font-semibold text-emerald-700">{docUploadStatus}</p>}
                  </div>

                  {/* Balance Override (HR/Admin when exceeding balance) */}
                  {selectedEmployeeYearBalance && effectiveDaysCount > selectedEmployeeYearBalance.remainingBalance && (
                    <label className="flex items-center gap-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs font-bold text-amber-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={adminBypass}
                        onChange={(e) => {
                          setAdminBypass(e.target.checked);
                          clearFieldError("daysCount");
                        }}
                      />
                      <span>
                        HR/Admin Override: Allow registration even though {effectiveDaysCount} d exceeds remaining balance (
                        {selectedEmployeeYearBalance.remainingBalance} d)
                      </span>
                    </label>
                  )}

                  {/* Auto-populated Audit Metadata */}
                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs text-slate-600">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Recorded By</span>
                      <span className="font-bold text-slate-800">{currentUser?.email || "hr@ethiopianre.com"}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Created Date</span>
                      <span className="font-bold text-slate-800">{todayIso}</span>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-3 border-t">
                    <button
                      type="button"
                      onClick={resetRegisterForm}
                      className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
                    >
                      Reset Form
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmitting || docUploading}
                      className="px-4 py-2 text-xs font-extrabold text-white bg-primary-custom hover:opacity-95 rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Save className="h-4 w-4 text-accent-custom" />
                      <span>{isSubmitting ? "Registering..." : "Register Leave"}</span>
                    </button>
                  </div>
                </form>
              </div>

              {/* Right Column: Live Employee Balance Check Panel */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-2xs">
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-600 flex items-center gap-2">
                    <FileCheck2 className="h-4 w-4 text-[#002B5B]" />
                    <span>Live Balance Check ({leaveYearInput})</span>
                  </h3>
                  {!selectedEmployeeYearBalance ? (
                    <p className="text-xs text-slate-400">Select an employee and leave type to preview live ledger balances.</p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">Opening Balance</span>
                        <span className="font-bold">{selectedEmployeeYearBalance.openingBalance} d</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">Annual Entitlement</span>
                        <span className="font-bold">{selectedEmployeeYearBalance.annualEntitlement} d</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">Carry-Over Balance</span>
                        <span className="font-bold text-indigo-700">{selectedEmployeeYearBalance.carriedForwardBalance} d</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">Additional Credits</span>
                        <span className="font-bold text-emerald-700">{selectedEmployeeYearBalance.additionalCredits || 0} d</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-600 font-bold">Total Available Leave</span>
                        <span className="font-black text-slate-800">
                          {selectedEmployeeYearBalance.totalAvailableLeave ?? 0} d
                        </span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">Leave Taken</span>
                        <span className="font-bold text-rose-600">{selectedEmployeeYearBalance.leaveUtilized} d</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500">Leave Adjustments</span>
                        <span className="font-bold text-amber-700">{selectedEmployeeYearBalance.leaveAdjustments || 0} d</span>
                      </div>
                      <div className="flex justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <span className="font-extrabold text-slate-800">Current Remaining</span>
                        <span className="font-black text-base text-emerald-700">
                          {selectedEmployeeYearBalance.remainingBalance} d
                        </span>
                      </div>
                      <div className="flex justify-between p-2.5 rounded-lg bg-sky-50 border border-sky-200">
                        <span className="font-bold text-sky-900">Projected After Leave</span>
                        <span
                          className={`font-black text-base ${
                            selectedEmployeeYearBalance.remainingBalance - effectiveDaysCount < 0
                              ? "text-rose-700"
                              : "text-[#002B5B]"
                          }`}
                        >
                          {Number((selectedEmployeeYearBalance.remainingBalance - effectiveDaysCount).toFixed(2))} d
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 3: LEAVE HISTORY & VERIFICATION    */}
      {/* ========================================== */}
      {activeSubTab === "history" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="bg-white border rounded-xl p-4 shadow-2xs space-y-3">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-[#002B5B]" />
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                  Leave History &amp; Record Verification ({filteredHistoryLeaves.length})
                </h2>
              </div>
              {canRegisterLeave && (
                <button
                  type="button"
                  onClick={handleOpenRegisterTab}
                  className="px-3.5 py-1.5 bg-primary-custom text-white text-xs font-bold rounded-lg hover:opacity-95 flex items-center gap-1 shadow-2xs"
                >
                  <Plus className="h-3.5 w-3.5 text-accent-custom" /> Register Leave
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2">
              <div className="relative lg:col-span-2">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search Name, ID, Ref #..."
                  value={histSearchTerm}
                  onChange={(e) => setHistSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 border rounded-lg text-xs"
                />
              </div>

              <select
                value={histEmpIdFilter}
                onChange={(e) => setHistEmpIdFilter(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Employees</option>
                {activeEmployees.map((emp) => (
                  <option key={emp.employeeId} value={emp.employeeId}>
                    {emp.employeeId} ({emp.fullName})
                  </option>
                ))}
              </select>

              <select
                value={histDeptFilter}
                onChange={(e) => setHistDeptFilter(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              <select
                value={histTypeFilter}
                onChange={(e) => setHistTypeFilter(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Leave Types</option>
                {activeLeaveTypes.map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>

              <select
                value={histYearFilter}
                onChange={(e) => setHistYearFilter(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Leave Years</option>
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>

              <select
                value={histStatusFilter}
                onChange={(e) => setHistStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Completed">Completed</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[11px] font-bold text-slate-500">Date Range:</span>
              <input
                type="date"
                value={histDateFrom}
                onChange={(e) => setHistDateFrom(e.target.value)}
                className="px-2.5 py-1 border rounded-lg text-xs"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={histDateTo}
                onChange={(e) => setHistDateTo(e.target.value)}
                className="px-2.5 py-1 border rounded-lg text-xs"
              />
              {(histSearchTerm || histEmpIdFilter || histDeptFilter || histTypeFilter || histYearFilter || histStatusFilter || histDateFrom || histDateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setHistSearchTerm("");
                    setHistEmpIdFilter("");
                    setHistDeptFilter("");
                    setHistTypeFilter("");
                    setHistYearFilter("");
                    setHistStatusFilter("");
                    setHistDateFrom("");
                    setHistDateTo("");
                  }}
                  className="px-2.5 py-1 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                    <th className="px-4 py-3">Leave Ref #</th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Leave Type</th>
                    <th className="px-4 py-3">Start – End Date</th>
                    <th className="px-4 py-3 text-center">Days</th>
                    <th className="px-4 py-3 text-center">Year</th>
                    <th className="px-4 py-3">Recorded By &amp; Date</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-center">Verification</th>
                    <th className="px-4 py-3">Remarks / Doc</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredHistoryLeaves.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="p-8 text-center text-slate-400 font-medium">
                        No leave history records match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredHistoryLeaves.map((l) => {
                      const emp = employees.find((e) => e.employeeId === l.employeeId);
                      const dept = emp ? departments.find((d) => d.id === emp.departmentId) : null;
                      const verification = verifyLeaveTransaction(l);
                      return (
                        <tr key={l.id} className="hover:bg-slate-50/50">
                          <td className="px-4 py-3 font-mono font-bold text-[#002B5B] whitespace-nowrap">
                            {l.leaveRefNo || l.id}
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-bold text-slate-800 block">{emp?.fullName || l.employeeName || l.employeeId}</span>
                            <span className="text-[10px] text-slate-500 font-semibold">
                              {l.employeeId} • {dept?.code || l.departmentName || "N/A"}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-bold text-sky-700 text-[11px]">{l.leaveType}</td>
                          <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                            {l.startDate} to {l.endDate}
                            {l.isHalfDay && (
                              <span className="ml-1.5 px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded text-[9px] font-bold">
                                Half ({l.halfDayPeriod})
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center font-extrabold text-slate-800">{l.daysCount} d</td>
                          <td className="px-4 py-3 text-center font-semibold">{inferLeaveYear(l)}</td>
                          <td className="px-4 py-3 text-[11px] text-slate-600">
                            <span className="block font-semibold truncate max-w-[140px]" title={l.recordedBy}>
                              {l.recordedBy}
                            </span>
                            <span className="text-[10px] text-slate-400">{(l.createdDate || "").slice(0, 10)}</span>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                l.status === "Active"
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : l.status === "Completed"
                                  ? "bg-blue-50 text-blue-700 border border-blue-200"
                                  : "bg-slate-100 text-slate-600 border border-slate-200"
                              }`}
                            >
                              {l.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span
                              title={verification.detail}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                verification.ok
                                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                  : "bg-rose-50 text-rose-800 border-rose-200"
                              }`}
                            >
                              {verification.ok ? (
                                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <AlertTriangle className="h-3 w-3 text-rose-600" />
                              )}
                              <span>{verification.label}</span>
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600 max-w-[170px]" title={l.remarks || l.reason}>
                            <div className="flex items-center gap-1.5">
                              <span className="truncate">{l.remarks || l.reason || "-"}</span>
                              {l.supportingDocumentUrl && (
                                <a
                                  href={l.supportingDocumentUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-sky-600 hover:text-sky-800 shrink-0"
                                  title="View Supporting Document"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                            {canModifyLeave || canDeleteLeave ? (
                              <>
                                {canModifyLeave && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditModal(l)}
                                    className="p-1 text-slate-400 hover:text-amber-600 hover:bg-slate-100 rounded"
                                    title="Edit / Correct Leave Record"
                                  >
                                    <Edit className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {canModifyLeave && l.status !== "Cancelled" && (
                                  <button
                                    type="button"
                                    onClick={() => handleCancelLeave(l)}
                                    className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded"
                                    title="Cancel Leave Record"
                                  >
                                    <Ban className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {canDeleteLeave && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmState({
                                        isOpen: true,
                                        title: "Soft-Delete Leave Record",
                                        message: (
                                          <span>
                                            Archive/delete this <strong>{l.leaveType}</strong> record (
                                            <strong>{l.leaveRefNo || l.id}</strong>) for{" "}
                                            <strong>{l.employeeName || l.employeeId}</strong>?
                                          </span>
                                        ),
                                        confirmText: "Delete Record",
                                        variant: "danger",
                                        onConfirm: () => {
                                          const ok = onDeleteLeave ? onDeleteLeave(l.id) : false;
                                          if (ok) toast.showSuccess("Leave record deleted.", "Record Deleted");
                                          setConfirmState(null);
                                        },
                                      })
                                    }
                                    className="p-1 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded"
                                    title="Delete Record"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </>
                            ) : (
                              <span className="text-[10px] text-slate-400 italic">Read-Only</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 4: LEAVE BALANCES (13 COLUMNS)     */}
      {/* ========================================== */}
      {activeSubTab === "balances" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="bg-white border rounded-xl p-4 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div>
                <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <Award className="h-4 w-4 text-amber-500" /> Employee Leave Balance Register ({filteredBalances.length} Records)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Total Available = Opening Balance + Annual Leave Entitlement + Carry-Over + Credits; Remaining = Total Available - Leave Taken - Adjustments
                </p>
              </div>
              {canAdjustBalance && (
                <button
                  type="button"
                  onClick={() => handleOpenAdjustmentShortcut()}
                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-900 text-xs font-bold rounded-lg transition-all flex items-center gap-1 shadow-2xs shrink-0"
                >
                  <Sliders className="h-3.5 w-3.5" /> New Balance Adjustment
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search Employee ID or Name..."
                  value={balanceSearchTerm}
                  onChange={(e) => setBalanceSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 border rounded-lg text-xs"
                />
              </div>
              <select
                value={balanceDeptFilter}
                onChange={(e) => setBalanceDeptFilter(e.target.value)}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                value={balanceTypeFilter}
                onChange={(e) => setBalanceTypeFilter(e.target.value)}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Leave Types</option>
                {activeLeaveTypes.map((lt) => (
                  <option key={lt.id} value={lt.name}>
                    {lt.name}
                  </option>
                ))}
              </select>
              <select
                value={balanceYearFilter}
                onChange={(e) => setBalanceYearFilter(e.target.value)}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-bold"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    Leave Year: {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-white border rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                    <th className="px-3 py-3">Employee ID</th>
                    <th className="px-3 py-3">Employee Name</th>
                    <th className="px-3 py-3">Department</th>
                    <th className="px-3 py-3">Leave Type</th>
                    <th className="px-3 py-3 text-center">Leave Year</th>
                    <th className="px-3 py-3 text-center">Opening Balance</th>
                    <th className="px-3 py-3 text-center">Annual Leave Entitlement</th>
                    <th className="px-3 py-3 text-center">Carry-Over Balance</th>
                    <th className="px-3 py-3 text-center">Additional Leave Credits</th>
                    <th className="px-3 py-3 text-center">Total Available Leave</th>
                    <th className="px-3 py-3 text-center">Leave Taken</th>
                    <th className="px-3 py-3 text-center">Leave Adjustments</th>
                    <th className="px-3 py-3 text-center bg-slate-100/80 font-extrabold text-slate-800">Remaining Balance</th>
                    <th className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 whitespace-nowrap">
                  {filteredBalances.length === 0 ? (
                    <tr>
                      <td colSpan={14} className="p-8 text-center text-slate-400">
                        No leave balance records found.
                      </td>
                    </tr>
                  ) : (
                    filteredBalances.map((bal) => (
                      <tr key={bal.id} className="hover:bg-slate-50/50">
                        <td className="px-3 py-3 font-mono font-bold text-primary-custom">{bal.employeeId}</td>
                        <td className="px-3 py-3 font-semibold text-slate-800">{bal.employeeName || bal.employeeId}</td>
                        <td className="px-3 py-3 text-slate-500 font-medium">{bal.departmentName || "N/A"}</td>
                        <td className="px-3 py-3 font-bold text-sky-700 text-[11px]">{bal.leaveTypeName}</td>
                        <td className="px-3 py-3 text-center font-semibold">{bal.leaveYear}</td>
                        <td className="px-3 py-3 text-center text-slate-700">{bal.openingBalance} d</td>
                        <td className="px-3 py-3 text-center text-slate-700">{bal.annualEntitlement} d</td>
                        <td className="px-3 py-3 text-center text-indigo-700 font-bold">{bal.carriedForwardBalance} d</td>
                        <td className="px-3 py-3 text-center text-emerald-700 font-semibold">{bal.additionalCredits || 0} d</td>
                        <td className="px-3 py-3 text-center font-extrabold text-slate-900">
                          {bal.totalAvailableLeave ?? 0} d
                        </td>
                        <td className="px-3 py-3 text-center text-rose-600 font-bold">{bal.leaveUtilized} d</td>
                        <td className="px-3 py-3 text-center text-amber-700 font-semibold">{bal.leaveAdjustments || 0} d</td>
                        <td
                          className={`px-3 py-3 text-center bg-slate-50 font-extrabold text-sm ${
                            bal.remainingBalance < 0 ? "text-rose-700" : "text-emerald-700"
                          }`}
                        >
                          {bal.remainingBalance} d
                        </td>
                        <td className="px-3 py-3 text-right">
                          {canAdjustBalance ? (
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenAdjustmentShortcut(bal.employeeId, bal.leaveTypeName, bal.leaveYear)
                              }
                              className="p-1 px-2 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
                            >
                              Adjust
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400 italic">Read-Only</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 5: CARRY-OVER MANAGEMENT           */}
      {/* ========================================== */}
      {activeSubTab === "carry_over" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                  <ArrowRightLeft className="h-4 w-4 text-indigo-600" />
                  <span>Leave Carry-Over Management</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Evaluate unused prior-year balances, enforce policy maximum carry-over caps, prevent duplicate carry-overs, and track expired days.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={coSourceYear}
                  onChange={(e) => setCoSourceYear(e.target.value)}
                  className="px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                >
                  {availableYears.map((y) => (
                    <option key={`src_${y}`} value={y}>
                      From: {y}
                    </option>
                  ))}
                </select>
                <span className="text-xs font-bold text-slate-400">&rarr;</span>
                <select
                  value={coDestYear}
                  onChange={(e) => setCoDestYear(e.target.value)}
                  className="px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                >
                  {availableYears.map((y) => (
                    <option key={`dst_${y}`} value={y}>
                      To: {y}
                    </option>
                  ))}
                </select>
                <select
                  value={coDeptFilter}
                  onChange={(e) => setCoDeptFilter(e.target.value)}
                  className="px-3 py-1.5 border rounded-lg text-xs font-semibold bg-white"
                >
                  <option value="">All Departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                {canManageCarryOver && (
                  <button
                    type="button"
                    onClick={handleBatchProcessCarryOvers}
                    className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-900 text-xs font-extrabold rounded-lg flex items-center gap-1.5 shadow-2xs"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Batch Process Eligible Carry-Overs</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div className="p-3.5 bg-indigo-50 border border-indigo-200 rounded-xl">
                <span className="text-[10px] font-bold uppercase text-indigo-700 block">Total Eligible Carry-Over</span>
                <span className="text-xl font-black text-indigo-900">
                  {carryOverEligibleRows.reduce((s, c) => s + c.eligibleCarryOver, 0)} d
                </span>
              </div>
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl">
                <span className="text-[10px] font-bold uppercase text-rose-700 block">Expired / Forfeited Above Cap</span>
                <span className="text-xl font-black text-rose-900">
                  {carryOverCandidates.reduce((s, c) => s + c.expiredAmount, 0)} d
                </span>
              </div>
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl">
                <span className="text-[10px] font-bold uppercase text-emerald-700 block">Recorded Ledger Entries ({coDestYear})</span>
                <span className="text-xl font-black text-emerald-900">{recordedCarryOversForYear.length}</span>
              </div>
            </div>
          </div>

          {/* Carry-Over Eligibility Matrix */}
          <div className="bg-white border rounded-xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3 bg-slate-50 border-b text-xs font-extrabold text-slate-800 uppercase tracking-wider">
              Carry-Over Eligibility Preview ({coSourceYear} &rarr; {coDestYear})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-4 py-2.5">Department</th>
                    <th className="px-4 py-2.5">Leave Type</th>
                    <th className="px-4 py-2.5 text-center">Unused ({coSourceYear})</th>
                    <th className="px-4 py-2.5 text-center">Policy Cap</th>
                    <th className="px-4 py-2.5 text-center">Eligible Carry-Over</th>
                    <th className="px-4 py-2.5 text-center">Expired / Forfeited</th>
                    <th className="px-4 py-2.5 text-center">Expiry Date</th>
                    <th className="px-4 py-2.5 text-center">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {carryOverEligibleRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="p-8 text-center text-slate-400">
                        No carry-over eligible balances found for {coSourceYear} &rarr; {coDestYear}.
                      </td>
                    </tr>
                  ) : (
                    carryOverEligibleRows.map((c) => (
                      <tr key={`${c.employeeId}_${c.leaveTypeId}`} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <span className="font-bold text-slate-800 block">{c.employeeName}</span>
                          <span className="text-[10px] font-mono text-[#002B5B]">{c.employeeId}</span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{c.departmentName}</td>
                        <td className="px-4 py-2.5 font-bold text-sky-700">{c.leaveTypeName}</td>
                        <td className="px-4 py-2.5 text-center font-semibold">{c.unusedPreviousBalance} d</td>
                        <td className="px-4 py-2.5 text-center text-slate-600">{c.maxPolicyLimit} d</td>
                        <td className="px-4 py-2.5 text-center font-extrabold text-indigo-700">
                          {c.existingCarryOverRecord?.carryOverAmount ?? c.eligibleCarryOver} d
                        </td>
                        <td className="px-4 py-2.5 text-center font-bold text-rose-600">
                          {c.existingCarryOverRecord?.expiredAmount ?? c.expiredAmount} d
                        </td>
                        <td className="px-4 py-2.5 text-center text-slate-600">{c.expirationDate || "No Expiry"}</td>
                        <td className="px-4 py-2.5 text-center">
                          {c.alreadyRecorded ? (
                            <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-[10px] font-bold">
                              Recorded
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-full text-[10px] font-bold">
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {canManageCarryOver && !c.alreadyRecorded && c.eligibleCarryOver > 0 ? (
                            <button
                              type="button"
                              onClick={() => handleOpenCarryOverModal(c)}
                              className="px-2.5 py-1 bg-[#002B5B] text-white text-[10px] font-bold rounded hover:opacity-95"
                            >
                              Approve Carry-Over
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400">
                              {c.alreadyRecorded ? c.existingCarryOverRecord?.recordedBy : "—"}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recorded Carry-Over Ledger */}
          <div className="bg-white border rounded-xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3 bg-slate-50 border-b text-xs font-extrabold text-slate-800 uppercase tracking-wider">
              Approved Carry-Over Ledger ({recordedCarryOversForYear.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-4 py-2.5">Leave Type</th>
                    <th className="px-4 py-2.5 text-center">Transition</th>
                    <th className="px-4 py-2.5 text-center">Carry-Over Days</th>
                    <th className="px-4 py-2.5 text-center">Expired / Forfeited</th>
                    <th className="px-4 py-2.5 text-center">Expiry Date</th>
                    <th className="px-4 py-2.5">Approval Reference</th>
                    <th className="px-4 py-2.5">Recorded By &amp; Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recordedCarryOversForYear.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-slate-400">
                        No approved carry-over records persisted for {coDestYear}.
                      </td>
                    </tr>
                  ) : (
                    recordedCarryOversForYear.map((co) => (
                      <tr key={co.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-bold text-slate-800">
                          {co.employeeName} <span className="text-[10px] font-mono text-slate-500">({co.employeeId})</span>
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-sky-700">{co.leaveTypeName}</td>
                        <td className="px-4 py-2.5 text-center font-semibold">
                          {co.sourceLeaveYear} &rarr; {co.destinationLeaveYear}
                        </td>
                        <td className="px-4 py-2.5 text-center font-black text-indigo-700">{co.carryOverAmount} d</td>
                        <td className="px-4 py-2.5 text-center font-bold text-rose-600">{co.expiredAmount} d</td>
                        <td className="px-4 py-2.5 text-center">{co.expirationDate || "No Expiry"}</td>
                        <td className="px-4 py-2.5 text-slate-600">{co.approvalReference || "-"}</td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-600">
                          {co.recordedBy} • {(co.recordedDate || "").slice(0, 10)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 6: LEAVE ADJUSTMENTS               */}
      {/* ========================================== */}
      {activeSubTab === "adjustments" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-in fade-in duration-200">
          {canAdjustBalance && (
            <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-2xs self-start">
              <div className="border-b pb-3">
                <h2 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-amber-600" />
                  <span>Record Leave Adjustment</span>
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Every adjustment writes to Firestore and immediately recalculates employee leave balances.
                </p>
              </div>

              <form noValidate onSubmit={handleSubmitAdjustment} className="space-y-3">
                <ValidationSummary errors={adjErrors} />

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Employee *</label>
                  <select
                    data-field="adjEmployeeId"
                    value={adjEmpId}
                    onChange={(e) => {
                      setAdjEmpId(e.target.value);
                      clearAdjError("adjEmployeeId");
                    }}
                    className={fieldInputClass(Boolean(adjErrors.adjEmployeeId), "w-full px-3 py-2 border rounded-lg text-xs font-bold bg-white")}
                  >
                    <option value="">-- Select Employee --</option>
                    {activeEmployees.map((emp) => (
                      <option key={emp.employeeId} value={emp.employeeId}>
                        {emp.employeeId} — {emp.fullName}
                      </option>
                    ))}
                  </select>
                  <FormFieldError error={adjErrors.adjEmployeeId} />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Leave Type *</label>
                    <select
                      data-field="adjLeaveTypeId"
                      value={adjLeaveType}
                      onChange={(e) => {
                        setAdjLeaveType(e.target.value);
                        clearAdjError("adjLeaveTypeId");
                      }}
                      className={fieldInputClass(Boolean(adjErrors.adjLeaveTypeId), "w-full px-3 py-2 border rounded-lg text-xs font-bold bg-white")}
                    >
                      {activeLeaveTypes.map((t) => (
                        <option key={t.id} value={t.name}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Leave Year *</label>
                    <select
                      data-field="adjLeaveYear"
                      value={adjLeaveYear}
                      onChange={(e) => {
                        setAdjLeaveYear(e.target.value);
                        clearAdjError("adjLeaveYear");
                      }}
                      className={fieldInputClass(Boolean(adjErrors.adjLeaveYear), "w-full px-3 py-2 border rounded-lg text-xs font-bold bg-white")}
                    >
                      {availableYears.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Adjustment Type *</label>
                  <select
                    value={adjType}
                    onChange={(e) => {
                      setAdjType(e.target.value as LeaveAdjustmentType);
                      clearAdjError("adjAmount");
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-bold bg-white"
                  >
                    {ADJUSTMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-xs">
                  <span className="text-slate-600 font-semibold">Current Remaining Balance</span>
                  <span className="font-black text-[#002B5B]">{adjCurrentBalance} days</span>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">
                    Adjustment Amount (Days) *
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    data-field="adjAmount"
                    value={adjAmount}
                    onChange={(e) => {
                      setAdjAmount(e.target.value);
                      clearAdjError("adjAmount");
                    }}
                    placeholder={adjType === "Correction" ? "e.g. 2 or -2" : "e.g. 3"}
                    className={fieldInputClass(Boolean(adjErrors.adjAmount), "w-full px-3 py-2 border rounded-lg text-xs font-bold")}
                  />
                  <FormFieldError error={adjErrors.adjAmount} />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Reference Document (Optional)</label>
                  <input
                    type="text"
                    value={adjRefDoc}
                    onChange={(e) => setAdjRefDoc(e.target.value)}
                    placeholder="Memo / Approval Ref #"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Mandatory Reason *</label>
                  <textarea
                    rows={2}
                    data-field="adjReason"
                    value={adjReason}
                    onChange={(e) => {
                      setAdjReason(e.target.value);
                      clearAdjError("adjReason");
                    }}
                    placeholder="Document justification for this adjustment..."
                    className={fieldInputClass(Boolean(adjErrors.adjReason), "w-full px-3 py-2 border rounded-lg text-xs")}
                  />
                  <FormFieldError error={adjErrors.adjReason} />
                </div>

                <div className="text-[11px] text-slate-500 flex justify-between pt-1">
                  <span>Recorded By: <strong>{currentUser?.email}</strong></span>
                  <span>Date: <strong>{todayIso}</strong></span>
                </div>

                <button
                  type="submit"
                  disabled={adjSubmitting}
                  className="w-full py-2 bg-primary-custom text-white text-xs font-extrabold rounded-lg hover:opacity-95 flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Save className="h-4 w-4 text-accent-custom" />
                  <span>{adjSubmitting ? "Saving..." : "Apply Leave Adjustment"}</span>
                </button>
              </form>
            </div>
          )}

          <div className={`${canAdjustBalance ? "lg:col-span-8" : "lg:col-span-12"} bg-white border rounded-xl overflow-hidden shadow-2xs`}>
            <div className="px-5 py-3.5 bg-slate-50 border-b flex items-center justify-between">
              <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                Leave Adjustments Ledger ({leaveAdjustments.filter((a) => isRecordInScope(a.employeeId)).length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-4 py-2.5">Leave Type / Year</th>
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5 text-center">Amount</th>
                    <th className="px-4 py-2.5 text-center">Prev &rarr; New</th>
                    <th className="px-4 py-2.5">Reason / Ref Doc</th>
                    <th className="px-4 py-2.5">Recorded By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leaveAdjustments.filter((a) => isRecordInScope(a.employeeId)).length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-400">
                        No leave balance adjustments recorded yet.
                      </td>
                    </tr>
                  ) : (
                    leaveAdjustments
                      .filter((a) => isRecordInScope(a.employeeId))
                      .map((adj) => (
                        <tr key={adj.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 whitespace-nowrap">{adj.dateRecorded || (adj.timestamp || "").slice(0, 10)}</td>
                          <td className="px-4 py-2.5">
                            <span className="font-bold text-slate-800 block">{adj.employeeName || adj.employeeId}</span>
                            <span className="text-[10px] font-mono text-slate-500">{adj.employeeId}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="font-bold text-sky-700 block">{adj.leaveTypeName}</span>
                            <span className="text-[10px] text-slate-500">{adj.leaveYear}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700">
                              {adj.adjustmentType}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-center font-black">
                            <span
                              className={
                                adj.adjustmentType === "Debit" || adj.adjustmentType === "Expiry / Forfeiture" || adj.amount < 0
                                  ? "text-rose-600"
                                  : "text-emerald-700"
                              }
                            >
                              {adj.adjustmentType === "Debit" || adj.adjustmentType === "Expiry / Forfeiture"
                                ? `-${Math.abs(adj.amount)} d`
                                : `${adj.amount > 0 ? "+" : ""}${adj.amount} d`}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-center text-slate-600 font-semibold">
                            {adj.previousRemaining} &rarr; {adj.newRemaining} d
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">
                            <span>{adj.reason}</span>
                            {adj.referenceDocument && (
                              <span className="block text-[10px] text-slate-400">Ref: {adj.referenceDocument}</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-[11px] text-slate-600">{adj.recordedBy || adj.performedBy}</td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 7: LEAVE BALANCE RECONCILIATION    */}
      {/* ========================================== */}
      {activeSubTab === "reconciliation" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                <Scale className="h-4 w-4 text-[#002B5B]" />
                <span>Leave Balance Reconciliation ({reconYear})</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Cross-checks entitlements, carry-overs, leave transactions, adjustments, dates, overlaps, and stored snapshots.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={reconYear}
                onChange={(e) => setReconYear(e.target.value)}
                className="px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
              >
                {availableYears.map((y) => (
                  <option key={`recon_${y}`} value={y}>
                    Leave Year: {y}
                  </option>
                ))}
              </select>
              {canReconcile && (
                <button
                  type="button"
                  onClick={handleRunRecalculation}
                  disabled={reconRunning}
                  className="px-3.5 py-1.5 bg-primary-custom text-white text-xs font-extrabold rounded-lg hover:opacity-95 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 text-accent-custom ${reconRunning ? "animate-spin" : ""}`} />
                  <span>{reconRunning ? "Recalculating..." : "Recalculate Balance"}</span>
                </button>
              )}
            </div>
          </div>

          {/* Reconciliation Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
            <div className="bg-white border rounded-xl p-4">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Ledger Accounts Checked</span>
              <span className="text-xl font-black text-slate-800">
                {reconciliationResult.recalculatedBalances.length}
              </span>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Total Anomalies Flagged</span>
              <span
                className={`text-xl font-black ${
                  reconciliationResult.issues.length > 0 ? "text-amber-700" : "text-emerald-700"
                }`}
              >
                {reconciliationResult.issues.length}
              </span>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">High-Severity Discrepancies</span>
              <span className="text-xl font-black text-rose-700">
                {reconciliationResult.issues.filter((i) => i.severity === "High").length}
              </span>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Audit Trail Entries</span>
              <span className="text-xl font-black text-[#002B5B]">{leaveAuditLogs.length}</span>
            </div>
          </div>

          {/* Discrepancies Table */}
          <div className="bg-white border rounded-xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3 bg-slate-50 border-b text-xs font-extrabold text-slate-800 uppercase tracking-wider">
              Flagged Anomalies &amp; Discrepancies ({reconciliationResult.issues.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                    <th className="px-4 py-2.5 text-center">Severity</th>
                    <th className="px-4 py-2.5">Issue Type</th>
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-4 py-2.5">Leave Type</th>
                    <th className="px-4 py-2.5">Details</th>
                    <th className="px-4 py-2.5 text-center">Expected</th>
                    <th className="px-4 py-2.5 text-center">Actual</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reconciliationResult.issues.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-emerald-700 font-bold">
                        All leave ledger accounts and transactions reconciled cleanly with 0 discrepancies!
                      </td>
                    </tr>
                  ) : (
                    reconciliationResult.issues.map((issue) => (
                      <tr key={issue.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              issue.severity === "High"
                                ? "bg-rose-100 text-rose-800"
                                : issue.severity === "Medium"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {issue.severity}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] font-bold text-slate-700">{issue.issueType}</td>
                        <td className="px-4 py-2.5 font-semibold text-slate-800">
                          {issue.employeeName} <span className="text-[10px] text-slate-500">({issue.employeeId})</span>
                        </td>
                        <td className="px-4 py-2.5 text-sky-700 font-bold">{issue.leaveTypeName}</td>
                        <td className="px-4 py-2.5 text-slate-600">{issue.description}</td>
                        <td className="px-4 py-2.5 text-center font-semibold text-emerald-700">
                          {issue.expectedValue ?? "-"}
                        </td>
                        <td className="px-4 py-2.5 text-center font-semibold text-rose-700">
                          {issue.actualValue ?? "-"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Ledger Comparison Matrix */}
          <div className="bg-white border rounded-xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3 bg-slate-50 border-b text-xs font-extrabold text-slate-800 uppercase tracking-wider">
              Ledger Comparison Matrix ({reconYear})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                    <th className="px-3 py-2.5">Employee</th>
                    <th className="px-3 py-2.5">Leave Type</th>
                    <th className="px-3 py-2.5 text-center">Entitlement</th>
                    <th className="px-3 py-2.5 text-center">Carry-Over</th>
                    <th className="px-3 py-2.5 text-center">Credits</th>
                    <th className="px-3 py-2.5 text-center">Taken</th>
                    <th className="px-3 py-2.5 text-center">Adjustments</th>
                    <th className="px-3 py-2.5 text-center">Recalculated</th>
                    <th className="px-3 py-2.5 text-center">Stored Snapshot</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 whitespace-nowrap">
                  {reconciliationResult.recalculatedBalances.map((bal) => {
                    const stored = leaveBalances.find((sb) => sb.id === bal.id);
                    const mismatch = stored && Math.abs(stored.remainingBalance - bal.remainingBalance) > 0.01;
                    return (
                      <tr key={`mat_${bal.id}`} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-semibold text-slate-800">
                          {bal.employeeName || bal.employeeId} ({bal.employeeId})
                        </td>
                        <td className="px-3 py-2.5 text-sky-700 font-bold">{bal.leaveTypeName}</td>
                        <td className="px-3 py-2.5 text-center">{bal.annualEntitlement} d</td>
                        <td className="px-3 py-2.5 text-center text-indigo-700 font-bold">{bal.carriedForwardBalance} d</td>
                        <td className="px-3 py-2.5 text-center text-emerald-700">{bal.additionalCredits || 0} d</td>
                        <td className="px-3 py-2.5 text-center text-rose-600 font-bold">{bal.leaveUtilized} d</td>
                        <td className="px-3 py-2.5 text-center text-amber-700">{bal.leaveAdjustments || 0} d</td>
                        <td className="px-3 py-2.5 text-center font-black text-[#002B5B]">{bal.remainingBalance} d</td>
                        <td className={`px-3 py-2.5 text-center font-bold ${mismatch ? "text-rose-700 bg-rose-50" : "text-slate-600"}`}>
                          {stored ? `${stored.remainingBalance} d` : "Not Persisted"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 8: UNIFIED MULTI-YEAR CSV IMPORT   */}
      {/* ========================================== */}
      {activeSubTab === "import" && canImportLeave && (
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* Header & Step 1: Download Unified CSV Template / Sample */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b pb-4">
              <div>
                <h2 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                  <Upload className="h-4 w-4 text-[#002B5B]" />
                  <span>Step 1 &amp; 2: Unified Multi-Year Leave CSV Import</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Import 3 years, 5 years, or any number of historical leave years for all employees using one standardized 16-column CSV template.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadUnifiedTemplate}
                  className="px-3.5 py-2 bg-primary-custom text-white text-xs font-extrabold rounded-lg hover:opacity-95 flex items-center gap-1.5 shadow-2xs"
                >
                  <Download className="h-3.5 w-3.5 text-accent-custom" />
                  <span>Download Unified CSV Template</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSampleMultiYearCsv}
                  className="px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-slate-900 text-xs font-extrabold rounded-lg flex items-center gap-1.5 shadow-2xs"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Download Sample Multi-Year CSV</span>
                </button>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-700">
                <Info className="h-3.5 w-3.5 text-sky-600" />
                <span>Required 16-Column Unified CSV Header Structure &amp; Rules</span>
              </div>
              <p className="text-[11px] font-mono text-slate-600 break-words leading-relaxed">
                {UNIFIED_LEAVE_CSV_HEADERS.join(" | ")}
              </p>
              <p className="text-[11px] text-slate-500">
                Multiple historical years (e.g., 2022–2026) and multiple leave types per employee can be included in a single UTF-8 CSV file. Rows are validated chronologically per employee and leave type.
              </p>
            </div>

            {/* Step 2: Upload CSV & Select Opening Balance Interpretation Mode */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-dashed border-slate-300 rounded-xl p-4 bg-slate-50/50 space-y-3">
                <label className="block text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                  Upload Unified Multi-Year Leave CSV (UTF-8)
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="px-4 py-2 bg-[#002B5B] text-white text-xs font-bold rounded-lg cursor-pointer hover:opacity-95 inline-flex items-center gap-2">
                    <Upload className="h-3.5 w-3.5 text-accent-custom" />
                    <span>{csvFileName ? "Choose Different CSV File" : "Select CSV File"}</span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleLeaveCsvFileUpload}
                      className="hidden"
                    />
                  </label>
                  {csvFileName && (
                    <span className="text-xs font-bold text-slate-700">
                      File: <span className="font-mono text-[#002B5B]">{csvFileName}</span>
                    </span>
                  )}
                </div>
                {csvHeaderErrors.length > 0 && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 space-y-1">
                    {csvHeaderErrors.map((err, i) => (
                      <p key={`hdr_err_${i}`} className="font-semibold flex items-start gap-1.5">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                        <span>{err}</span>
                      </p>
                    ))}
                  </div>
                )}
                {csvImportResultMsg && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-semibold flex items-start gap-1.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                    <span>{csvImportResultMsg}</span>
                  </div>
                )}
              </div>

              <div className="border border-slate-200 rounded-xl p-4 space-y-2.5">
                <label className="block text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                  Opening Balance Interpretation Mode *
                </label>
                <div className="space-y-2">
                  <label
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                      openingInterpretation === "excludes_carry_over"
                        ? "bg-sky-50 border-sky-300"
                        : "bg-white border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="radio"
                      name="openingInterpretation"
                      checked={openingInterpretation === "excludes_carry_over"}
                      onChange={() => setOpeningInterpretation("excludes_carry_over")}
                      className="mt-0.5"
                    />
                    <div className="text-xs">
                      <span className="font-extrabold text-slate-800 block">
                        Opening Balance Excludes Carry-Over
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Total Available = Opening Balance + Annual Entitlement + Carry-Over Days + Additional Credits
                      </span>
                    </div>
                  </label>
                  <label
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                      openingInterpretation === "includes_carry_over"
                        ? "bg-amber-50 border-amber-300"
                        : "bg-white border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="radio"
                      name="openingInterpretation"
                      checked={openingInterpretation === "includes_carry_over"}
                      onChange={() => setOpeningInterpretation("includes_carry_over")}
                      className="mt-0.5"
                    />
                    <div className="text-xs">
                      <span className="font-extrabold text-slate-800 block">
                        Opening Balance Includes Carry-Over
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Total Available = Opening Balance (already includes Carry-Over Days) + Annual Entitlement + Additional Credits (never double-counted)
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Step 3, 4 & 5: Validation Summary, Preview Table, Error Report & Import Execution */}
          {csvParsedRows.length > 0 && (
            <>
              {/* Step 5 Summary Cards & Commit Controls */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <FileCheck2 className="h-4 w-4 text-emerald-600" />
                    <span>Step 5: Import Confirmation Summary ({csvFileName})</span>
                  </h3>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipExistingRecords}
                        onChange={(e) => setSkipExistingRecords(e.target.checked)}
                      />
                      <span>Skip Existing Records (idempotent re-upload protection)</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleClearCsvImport}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg"
                    >
                      Cancel / Clear Import
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmCsvImport}
                      disabled={
                        csvImporting ||
                        csvHeaderErrors.length > 0 ||
                        (skipExistingRecords ? csvValidation.summary.readyCount === 0 : csvValidation.summary.validCount === 0)
                      }
                      className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>
                        {csvImporting
                          ? "Importing..."
                          : `Confirm & Import Valid Rows (${
                              skipExistingRecords
                                ? csvValidation.summary.readyCount
                                : csvValidation.summary.validCount
                            })`}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 border rounded-lg">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Total Rows</span>
                    <span className="text-lg font-black text-slate-800">{csvValidation.summary.totalRows}</span>
                  </div>
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
                    <span className="text-[10px] font-bold uppercase text-emerald-700 block">Valid Rows</span>
                    <span className="text-lg font-black text-emerald-700">{csvValidation.summary.validCount}</span>
                  </div>
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg">
                    <span className="text-[10px] font-bold uppercase text-rose-700 block">Invalid Rows</span>
                    <span className="text-lg font-black text-rose-700">{csvValidation.summary.invalidCount}</span>
                  </div>
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
                    <span className="text-[10px] font-bold uppercase text-amber-700 block">Duplicates</span>
                    <span className="text-lg font-black text-amber-700">{csvValidation.summary.duplicateCount}</span>
                  </div>
                  <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg">
                    <span className="text-[10px] font-bold uppercase text-indigo-700 block">Existing</span>
                    <span className="text-lg font-black text-indigo-700">{csvValidation.summary.existingCount}</span>
                  </div>
                  <div className="p-3 bg-sky-50 border border-sky-200 rounded-lg">
                    <span className="text-[10px] font-bold uppercase text-sky-700 block">Ready to Import</span>
                    <span className="text-lg font-black text-sky-800">
                      {skipExistingRecords ? csvValidation.summary.readyCount : csvValidation.summary.validCount}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 border rounded-lg">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Years Covered</span>
                    <span className="text-xs font-black text-[#002B5B] block mt-1">
                      {csvValidation.summary.yearsCovered.join(", ") || "-"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Step 4: Row-by-Row Validation Errors Summary + Download Error Report CSV */}
              {csvValidation.validatedRows.some((r) => !r.isValid || r.warnings.length > 0) && (
                <div className="bg-white border border-rose-200 rounded-xl overflow-hidden shadow-2xs">
                  <div className="px-5 py-3 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-rose-900 flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-rose-600" />
                      <span>
                        Step 4: Validation Errors &amp; Warnings (
                        {csvValidation.validatedRows.filter((r) => !r.isValid).length} invalid,{" "}
                        {csvValidation.validatedRows.filter((r) => r.warnings.length > 0).length} warnings)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={handleDownloadErrorReportCsv}
                      className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg flex items-center gap-1.5"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download Error Report CSV</span>
                    </button>
                  </div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-rose-100 text-xs">
                    {csvValidation.validatedRows
                      .filter((r) => !r.isValid || r.warnings.length > 0)
                      .map((r) => (
                        <div key={`err_${r.csvRowNumber}`} className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-bold text-slate-700">Row #{r.csvRowNumber}</span>{" "}
                            <span className="font-bold text-[#002B5B]">
                              {r.employeeId} — {r.leaveTypeName} ({r.leaveYear})
                            </span>
                            {r.errors.map((errMsg, idx) => (
                              <p key={`e_${idx}`} className="text-rose-700 font-semibold mt-0.5">
                                Error: {errMsg}
                              </p>
                            ))}
                            {r.warnings.map((warnMsg, idx) => (
                              <p key={`w_${idx}`} className="text-amber-700 font-medium mt-0.5">
                                Warning: {warnMsg}
                              </p>
                            ))}
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase shrink-0 ${
                              r.status === "invalid" || r.status === "duplicate"
                                ? "bg-rose-100 text-rose-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {r.status}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* Step 3: Filterable Preview Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                <div className="px-5 py-3 bg-slate-50 border-b flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                    Step 3: Multi-Year CSV Validation Preview ({filteredCsvPreviewRows.length} of{" "}
                    {csvValidation.validatedRows.length} rows)
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        value={csvPreviewEmpFilter}
                        onChange={(e) => setCsvPreviewEmpFilter(e.target.value)}
                        placeholder="Filter employee..."
                        className="pl-8 pr-3 py-1 border rounded-lg text-xs bg-white"
                      />
                    </div>
                    <select
                      value={csvPreviewTypeFilter}
                      onChange={(e) => setCsvPreviewTypeFilter(e.target.value)}
                      className="px-2.5 py-1 border rounded-lg text-xs bg-white font-semibold"
                    >
                      <option value="">All Leave Types</option>
                      {activeLeaveTypes.map((lt) => (
                        <option key={`pv_${lt.id}`} value={lt.name}>
                          {lt.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={csvPreviewYearFilter}
                      onChange={(e) => setCsvPreviewYearFilter(e.target.value)}
                      className="px-2.5 py-1 border rounded-lg text-xs bg-white font-semibold"
                    >
                      <option value="">All Years</option>
                      {csvValidation.summary.yearsCovered.map((y) => (
                        <option key={`pvy_${y}`} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                    <select
                      value={csvPreviewStatusFilter}
                      onChange={(e) => setCsvPreviewStatusFilter(e.target.value)}
                      className="px-2.5 py-1 border rounded-lg text-xs bg-white font-semibold"
                    >
                      <option value="all">All Statuses</option>
                      <option value="valid">Valid</option>
                      <option value="existing">Existing</option>
                      <option value="duplicate">Duplicate</option>
                      <option value="invalid">Invalid</option>
                    </select>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                        <th className="px-3 py-2.5">Row</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Employee ID</th>
                        <th className="px-3 py-2.5">Name</th>
                        <th className="px-3 py-2.5">Leave Type</th>
                        <th className="px-3 py-2.5 text-center">Year</th>
                        <th className="px-3 py-2.5 text-center">Opening</th>
                        <th className="px-3 py-2.5 text-center">Entitlement</th>
                        <th className="px-3 py-2.5 text-center">Carry-Over</th>
                        <th className="px-3 py-2.5 text-center">Credits</th>
                        <th className="px-3 py-2.5 text-center">Taken</th>
                        <th className="px-3 py-2.5 text-center">Adj.</th>
                        <th className="px-3 py-2.5 text-center">Remaining</th>
                        <th className="px-3 py-2.5">Validation Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredCsvPreviewRows.map((row) => (
                        <tr
                          key={`pvrow_${row.csvRowNumber}`}
                          className={!row.isValid ? "bg-rose-50/40" : row.isExistingRecord ? "bg-indigo-50/30" : "hover:bg-slate-50"}
                        >
                          <td className="px-3 py-2 font-mono text-slate-500">#{row.csvRowNumber}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                                row.status === "valid"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : row.status === "existing"
                                  ? "bg-indigo-100 text-indigo-800"
                                  : row.status === "duplicate"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-rose-100 text-rose-800"
                              }`}
                            >
                              {row.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono font-bold text-[#002B5B]">{row.employeeId}</td>
                          <td className="px-3 py-2 font-semibold text-slate-800">{row.employeeName || "-"}</td>
                          <td className="px-3 py-2 font-bold text-sky-700">{row.leaveTypeName}</td>
                          <td className="px-3 py-2 text-center font-bold">{row.leaveYear}</td>
                          <td className="px-3 py-2 text-center">{Number.isNaN(row.openingBalance) ? "-" : row.openingBalance}</td>
                          <td className="px-3 py-2 text-center">{Number.isNaN(row.annualEntitlement) ? "-" : row.annualEntitlement}</td>
                          <td className="px-3 py-2 text-center text-indigo-700 font-bold">
                            {Number.isNaN(row.carryOverDays) ? "-" : row.carryOverDays}
                            {row.carryOverSourceYear ? (
                              <span className="block text-[9px] text-slate-400">from {row.carryOverSourceYear}</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-center text-emerald-700">
                            {Number.isNaN(row.additionalCredits) ? "-" : row.additionalCredits}
                          </td>
                          <td className="px-3 py-2 text-center text-rose-600 font-bold">
                            {Number.isNaN(row.leaveTaken) ? "-" : row.leaveTaken}
                          </td>
                          <td className="px-3 py-2 text-center text-amber-700">
                            {Number.isNaN(row.leaveAdjustments) ? "-" : row.leaveAdjustments}
                          </td>
                          <td className="px-3 py-2 text-center font-black text-[#002B5B]">
                            {Number.isNaN(row.computedRemainingBalance) ? "-" : `${row.computedRemainingBalance} d`}
                          </td>
                          <td className="px-3 py-2 text-[11px] max-w-xs">
                            {row.errors.length > 0 ? (
                              <span className="text-rose-700 font-semibold">{row.errors[0]}</span>
                            ) : row.warnings.length > 0 ? (
                              <span className="text-amber-700">{row.warnings[0]}</span>
                            ) : (
                              <span className="text-emerald-700 font-semibold">Verified</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* Persistent Import History Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3 bg-slate-50 border-b flex items-center justify-between">
              <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <History className="h-4 w-4 text-[#002B5B]" />
                <span>Unified Leave CSV Import History ({leaveImportLogs.length})</span>
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                    <th className="px-3 py-2.5">Batch ID</th>
                    <th className="px-3 py-2.5">Filename</th>
                    <th className="px-3 py-2.5">Imported By</th>
                    <th className="px-3 py-2.5">Date / Time</th>
                    <th className="px-3 py-2.5">Opening Mode</th>
                    <th className="px-3 py-2.5">Years Covered</th>
                    <th className="px-3 py-2.5 text-center">Created</th>
                    <th className="px-3 py-2.5 text-center">Updated</th>
                    <th className="px-3 py-2.5 text-center">Skipped</th>
                    <th className="px-3 py-2.5 text-center">Invalid</th>
                    <th className="px-3 py-2.5 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 whitespace-nowrap">
                  {leaveImportLogs.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="p-6 text-center text-slate-400 font-medium">
                        No leave CSV import batches recorded yet.
                      </td>
                    </tr>
                  ) : (
                    leaveImportLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono font-bold text-[#002B5B]">{log.importBatchId}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-800">{log.filename}</td>
                        <td className="px-3 py-2.5 text-slate-600">{log.importedBy}</td>
                        <td className="px-3 py-2.5 text-slate-500">{log.importedDate}</td>
                        <td className="px-3 py-2.5 text-[11px]">
                          {log.openingBalanceInterpretation === "includes_carry_over"
                            ? "Includes Carry-Over"
                            : "Excludes Carry-Over"}
                        </td>
                        <td className="px-3 py-2.5 font-bold text-sky-700">
                          {(log.yearsCovered || []).join(", ") || "-"}
                        </td>
                        <td className="px-3 py-2.5 text-center font-bold text-emerald-700">{log.successfulRecords}</td>
                        <td className="px-3 py-2.5 text-center font-bold text-indigo-700">{log.updatedRecords}</td>
                        <td className="px-3 py-2.5 text-center text-amber-700">{log.skippedRecords}</td>
                        <td className="px-3 py-2.5 text-center text-rose-700">{log.invalidRecords}</td>
                        <td className="px-3 py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              log.status === "Completed"
                                ? "bg-emerald-100 text-emerald-800"
                                : log.status === "Completed with Skips"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {log.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 9: LEAVE CALENDAR                  */}
      {/* ========================================== */}
      {activeSubTab === "calendar" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="bg-white border rounded-xl p-4 shadow-2xs flex flex-col md:flex-row justify-between items-center gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (calMonth === 0) {
                    setCalMonth(11);
                    setCalYear(calYear - 1);
                  } else {
                    setCalMonth(calMonth - 1);
                  }
                }}
                className="p-1.5 border rounded-lg hover:bg-slate-50 font-bold text-xs"
              >
                &larr; Prev
              </button>
              <h2 className="text-sm font-extrabold text-slate-800 tracking-wide">
                {monthName} {calYear} Schedule
              </h2>
              <button
                type="button"
                onClick={() => {
                  if (calMonth === 11) {
                    setCalMonth(0);
                    setCalYear(calYear + 1);
                  } else {
                    setCalMonth(calMonth + 1);
                  }
                }}
                className="p-1.5 border rounded-lg hover:bg-slate-50 font-bold text-xs"
              >
                Next &rarr;
              </button>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={calDeptFilter}
                onChange={(e) => setCalDeptFilter(e.target.value)}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {calOverlaps.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>Department Overlap Notice:</strong> Multiple employees in <strong>{calOverlaps[0].deptName}</strong> are on leave on{" "}
                {calOverlaps[0].date}.
              </span>
            </div>
          )}

          <div className="bg-white border rounded-xl p-4 shadow-2xs overflow-x-auto">
            <div className="min-w-[800px]">
              <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold text-slate-500 uppercase pb-2 border-b">
                <span>Sun</span>
                <span>Mon</span>
                <span>Tue</span>
                <span>Wed</span>
                <span>Thu</span>
                <span>Fri</span>
                <span>Sat</span>
              </div>

              <div className="grid grid-cols-7 gap-1 pt-2">
                {Array.from({ length: daysInMonth }).map((_, i) => {
                  const dayNum = i + 1;
                  const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
                  const dateObj = new Date(Date.UTC(calYear, calMonth, dayNum));
                  const dayOfWeek = dateObj.getUTCDay();
                  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
                  const holiday = holidays.find((h) => h.date === dateStr);

                  const activeOnDay = leaves.filter((l) => {
                    if (l.isDeleted || l.status === "Cancelled" || !isRecordInScope(l.employeeId)) return false;
                    const emp = employees.find((e) => e.employeeId === l.employeeId);
                    if (calDeptFilter && emp?.departmentId !== calDeptFilter) return false;
                    return l.startDate <= dateStr && l.endDate >= dateStr;
                  });

                  return (
                    <div
                      key={dayNum}
                      className={`min-h-[90px] p-1.5 border rounded-lg flex flex-col justify-between text-left transition-all ${
                        isWeekend ? "bg-slate-50/70 border-slate-100" : "bg-white border-slate-200"
                      } ${holiday ? "bg-amber-50/60 border-amber-200" : ""}`}
                    >
                      <div className="flex justify-between items-center text-[10px] font-bold">
                        <span className={holiday ? "text-amber-800 font-extrabold" : "text-slate-700"}>{dayNum}</span>
                        {holiday && (
                          <span className="p-0.5 bg-amber-200 text-amber-900 rounded text-[8px] font-black" title={holiday.name}>
                            Holiday
                          </span>
                        )}
                      </div>

                      <div className="space-y-1 mt-1">
                        {activeOnDay.map((l) => {
                          const emp = employees.find((e) => e.employeeId === l.employeeId);
                          return (
                            <div
                              key={l.id}
                              className="p-1 bg-sky-50 border border-sky-200 text-sky-900 rounded text-[9px] font-extrabold truncate"
                              title={`${emp?.fullName || l.employeeId} - ${l.leaveType}`}
                            >
                              {(emp?.fullName || l.employeeId).split(" ")[0]} ({l.leaveType.split(" ")[0]})
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 9: LEAVE CONFIGURATION             */}
      {/* ========================================== */}
      {activeSubTab === "config" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs p-5 space-y-4">
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-primary-custom" /> Configured Leave Policies &amp; Entitlements
                </h3>
                <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                  Configure accruals, carry-forward caps, paid status, and documentation requirements.
                </p>
              </div>
              {canEditConfig && (
                <button
                  type="button"
                  onClick={() => handleOpenTypeModal()}
                  className="px-3 py-1.5 bg-primary-custom text-white text-xs font-bold rounded-lg hover:opacity-95 flex items-center gap-1"
                >
                  <Plus className="h-3.5 w-3.5 text-accent-custom" /> Create Leave Type
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="p-3">Policy Name</th>
                    <th className="p-3">Code</th>
                    <th className="p-3 text-center">Entitlement</th>
                    <th className="p-3 text-center">Paid Status</th>
                    <th className="p-3 text-center">Carry-Forward Limit</th>
                    <th className="p-3 text-center">Doc Required</th>
                    <th className="p-3 text-center">Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leaveTypesConfig.map((lt) => (
                    <tr key={lt.id} className="hover:bg-slate-50/50">
                      <td className="p-3 font-bold text-slate-800">{lt.name}</td>
                      <td className="p-3 font-bold text-primary-custom">{lt.code}</td>
                      <td className="p-3 text-center font-bold text-slate-800">{lt.annualEntitlement} Days</td>
                      <td className="p-3 text-center font-semibold">
                        {lt.isPaid ? (
                          <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded-full border border-emerald-200 text-[10px]">
                            Paid
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-rose-50 text-rose-700 rounded-full border border-rose-200 text-[10px]">
                            Unpaid
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-center text-slate-600">
                        {lt.carryForwardEligible ? `${lt.maxCarryForwardDays} Days Max` : "No"}
                      </td>
                      <td className="p-3 text-center font-medium">
                        {lt.requiresSupportingDocument ? "Yes (Mandatory)" : "Optional"}
                      </td>
                      <td className="p-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            lt.status === "Active"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {lt.status}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        {canEditConfig ? (
                          <button
                            type="button"
                            onClick={() => handleOpenTypeModal(lt)}
                            className="p-1 text-slate-400 hover:text-amber-600 hover:bg-slate-100 rounded"
                          >
                            <Edit className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400 italic">Read-Only</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs p-5 space-y-4">
            <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
              <Calendar className="h-4 w-4 text-sky-600" /> Leave Year &amp; Working Day Schedule Policy
            </h3>
            <form noValidate onSubmit={handleSaveYearConfig} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
              <div className="md:col-span-3">
                <ValidationSummary errors={lyErrors} />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Leave Year Name *</label>
                <input
                  type="text"
                  data-field="lyName"
                  value={lyYearName}
                  onChange={(e) => {
                    setLyYearName(e.target.value);
                    clearLyError("lyName");
                  }}
                  readOnly={!canEditConfig}
                  className={fieldInputClass(Boolean(lyErrors.lyName), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold read-only:bg-slate-50")}
                />
                <FormFieldError error={lyErrors.lyName} />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Start Date *</label>
                <input
                  type="date"
                  data-field="lyStart"
                  value={lyStart}
                  onChange={(e) => {
                    setLyStart(e.target.value);
                    clearLyError("lyStart");
                  }}
                  readOnly={!canEditConfig}
                  className={fieldInputClass(Boolean(lyErrors.lyStart), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold read-only:bg-slate-50")}
                />
                <FormFieldError error={lyErrors.lyStart} />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">End Date *</label>
                <input
                  type="date"
                  data-field="lyEnd"
                  value={lyEnd}
                  onChange={(e) => {
                    setLyEnd(e.target.value);
                    clearLyError("lyEnd");
                  }}
                  readOnly={!canEditConfig}
                  className={fieldInputClass(Boolean(lyErrors.lyEnd), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold read-only:bg-slate-50")}
                />
                <FormFieldError error={lyErrors.lyEnd} />
              </div>

              <div className="md:col-span-3 space-y-1 pt-2" data-field="lyWorkingDays">
                <label className="block text-xs font-bold text-slate-700">Company Working Days *</label>
                <div className="flex flex-wrap gap-2">
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
                    <label key={day} className="flex items-center gap-1.5 px-3 py-1 border rounded-lg text-xs font-bold bg-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={lyWorkingDays.includes(day)}
                        disabled={!canEditConfig}
                        onChange={(e) => {
                          clearLyError("lyWorkingDays");
                          if (e.target.checked) setLyWorkingDays([...lyWorkingDays, day]);
                          else setLyWorkingDays(lyWorkingDays.filter((d) => d !== day));
                        }}
                      />
                      <span>{day}</span>
                    </label>
                  ))}
                </div>
                <FormFieldError error={lyErrors.lyWorkingDays} />
              </div>

              <div className="md:col-span-3 flex justify-end">
                {canEditConfig ? (
                  <button
                    type="submit"
                    className="px-4 py-2 bg-primary-custom text-white font-bold text-xs rounded-lg hover:opacity-95 flex items-center gap-1"
                  >
                    <Save className="h-4 w-4 text-accent-custom" /> Save Schedule Policy
                  </button>
                ) : (
                  <div className="w-full flex items-center gap-2 text-xs font-semibold text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>Read-Only Mode: Schedule rules and working days are locked.</span>
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 11: LEAVE REPORTS (9 REPORTS)      */}
      {/* ========================================== */}
      {activeSubTab === "reports" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="bg-white border rounded-xl p-4 shadow-2xs space-y-3 no-print">
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="p-1.5 bg-sky-50 text-sky-600 rounded-lg">
                  <FileSpreadsheet className="h-4 w-4" />
                </span>
                <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                  Leave Reports &amp; Compliance
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-end">
                <select
                  value={reportType}
                  onChange={(e) => {
                    const nextType = e.target.value as LeaveReportKind;
                    setReportType(nextType);
                    if (nextType === "multi_year") {
                      setReportYearFilter("ALL");
                    } else if (nextType !== "import_history" && reportYearFilter === "ALL") {
                      setReportYearFilter(activeLeaveYear);
                    }
                  }}
                  className="px-3 py-1.5 border rounded-lg text-xs bg-white font-bold text-slate-800"
                >
                  <option value="balance">Employee Leave Balance Report</option>
                  <option value="taken">Annual Leave Taken Report</option>
                  <option value="carry_over">Carry-Over Report</option>
                  <option value="history">Leave Transaction History</option>
                  <option value="reconciliation">Leave Balance Reconciliation Report</option>
                  <option value="expiration">Leave Expiry Report</option>
                  <option value="department">Department Leave Summary</option>
                  <option value="multi_year">Multi-Year Leave Balance Report</option>
                  {!isEmployeeRole && !isDeptHead && (
                    <option value="import_history">CSV Import History Report</option>
                  )}
                </select>

                {canPrint && (
                  <ReportPrintButton
                    printData={buildLeaveReportPayload}
                    companyConfig={companyConfig}
                    id="btn-print-leave-report"
                  />
                )}
                {canExport && (
                  <>
                    <ReportPDFExportButton
                      reportData={buildLeaveReportPayload}
                      companyConfig={companyConfig}
                      id="btn-pdf-leave-report"
                    />
                    <button
                      type="button"
                      onClick={handleExportReportCSV}
                      className="px-3 py-1.5 bg-emerald-600 text-white font-bold text-xs rounded-lg hover:bg-emerald-700 flex items-center gap-1.5 shadow-2xs"
                    >
                      <Download className="h-3.5 w-3.5" /> Export Excel
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <select
                value={reportEmpFilter}
                onChange={(e) => setReportEmpFilter(e.target.value)}
                disabled={reportType === "import_history"}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold disabled:opacity-50"
              >
                <option value="">All Employees</option>
                {activeEmployees.map((emp) => (
                  <option key={emp.employeeId} value={emp.employeeId}>
                    {emp.employeeId} — {emp.fullName}
                  </option>
                ))}
              </select>
              <select
                value={reportDeptFilter}
                onChange={(e) => setReportDeptFilter(e.target.value)}
                disabled={reportType === "import_history"}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold disabled:opacity-50"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                value={reportTypeFilter}
                onChange={(e) => setReportTypeFilter(e.target.value)}
                disabled={reportType === "import_history"}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold disabled:opacity-50"
              >
                <option value="">All Leave Types</option>
                {activeLeaveTypes.map((lt) => (
                  <option key={lt.id} value={lt.name}>
                    {lt.name}
                  </option>
                ))}
              </select>
              <select
                value={reportYearFilter}
                onChange={(e) => setReportYearFilter(e.target.value)}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-bold"
              >
                {(reportType === "multi_year" || reportType === "import_history") && (
                  <option value="ALL">All Leave Years (Multi-Year)</option>
                )}
                {availableYears.map((y) => (
                  <option key={`rep_${y}`} value={y}>
                    Leave Year: {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Branded Report Preview Canvas */}
          <div className="bg-white border rounded-xl p-6 sm:p-8 shadow-2xs printable-canvas">
            <CompanyReportHeader
              companyConfig={companyConfig}
              reportTitle={leaveReportTitleMap[reportType]}
              reportingPeriod={
                reportYearFilter === "ALL"
                  ? "All Leave Years (Multi-Year)"
                  : `Leave Year ${effectiveSingleReportYear}`
              }
              departmentOrUnit={
                reportType === "import_history"
                  ? "Corporate HR Ledger"
                  : departments.find((d) => d.id === reportDeptFilter)?.name || "All Departments"
              }
              generatedBy={currentUser?.fullName || currentUser?.email}
            />

            <div className="overflow-x-auto">
              {reportType === "balance" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                      <th className="p-2.5 border-r">Employee ID</th>
                      <th className="p-2.5 border-r">Employee Name</th>
                      <th className="p-2.5 border-r">Department</th>
                      <th className="p-2.5 border-r">Leave Type</th>
                      <th className="p-2.5 border-r text-center">Year</th>
                      <th className="p-2.5 border-r text-center">Opening</th>
                      <th className="p-2.5 border-r text-center">Entitlement</th>
                      <th className="p-2.5 border-r text-center">Carry-Over</th>
                      <th className="p-2.5 border-r text-center">Credits</th>
                      <th className="p-2.5 border-r text-center">Total Available</th>
                      <th className="p-2.5 border-r text-center">Taken</th>
                      <th className="p-2.5 border-r text-center">Adjustments</th>
                      <th className="p-2.5 text-center font-extrabold">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportBalances.map((b) => (
                      <tr key={`rb_${b.id}`} className="hover:bg-slate-50">
                        <td className="p-2.5 border-r font-mono font-bold text-primary-custom">{b.employeeId}</td>
                        <td className="p-2.5 border-r font-semibold text-slate-800">{b.employeeName || b.employeeId}</td>
                        <td className="p-2.5 border-r text-slate-500">{b.departmentName || "-"}</td>
                        <td className="p-2.5 border-r font-bold text-sky-700">{b.leaveTypeName}</td>
                        <td className="p-2.5 border-r text-center">{b.leaveYear}</td>
                        <td className="p-2.5 border-r text-center">{b.openingBalance} d</td>
                        <td className="p-2.5 border-r text-center">{b.annualEntitlement} d</td>
                        <td className="p-2.5 border-r text-center text-indigo-700 font-bold">{b.carriedForwardBalance} d</td>
                        <td className="p-2.5 border-r text-center text-emerald-700">{b.additionalCredits || 0} d</td>
                        <td className="p-2.5 border-r text-center font-bold">{b.totalAvailableLeave ?? 0} d</td>
                        <td className="p-2.5 border-r text-center text-rose-600 font-bold">{b.leaveUtilized} d</td>
                        <td className="p-2.5 border-r text-center text-amber-700">{b.leaveAdjustments || 0} d</td>
                        <td className="p-2.5 text-center font-extrabold text-emerald-700">{b.remainingBalance} d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {reportType === "taken" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase">
                      <th className="p-3 border-r">Employee ID</th>
                      <th className="p-3 border-r">Employee Name</th>
                      <th className="p-3 border-r">Department</th>
                      <th className="p-3 border-r">Leave Type</th>
                      <th className="p-3 border-r text-center">Leave Year</th>
                      <th className="p-3 border-r text-center">Total Available</th>
                      <th className="p-3 border-r text-center">Leave Taken</th>
                      <th className="p-3 text-center">Remaining Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportBalances.map((b) => (
                      <tr key={`rt_${b.id}`} className="hover:bg-slate-50">
                        <td className="p-3 border-r font-mono font-bold text-primary-custom">{b.employeeId}</td>
                        <td className="p-3 border-r font-semibold text-slate-800">{b.employeeName || b.employeeId}</td>
                        <td className="p-3 border-r text-slate-500">{b.departmentName || "-"}</td>
                        <td className="p-3 border-r font-bold text-sky-700">{b.leaveTypeName}</td>
                        <td className="p-3 border-r text-center">{b.leaveYear}</td>
                        <td className="p-3 border-r text-center">{b.totalAvailableLeave ?? 0} d</td>
                        <td className="p-3 border-r text-center font-extrabold text-rose-600">{b.leaveUtilized} d</td>
                        <td className="p-3 text-center font-extrabold text-emerald-700">{b.remainingBalance} d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {reportType === "carry_over" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase">
                      <th className="p-3 border-r">Employee ID</th>
                      <th className="p-3 border-r">Employee Name</th>
                      <th className="p-3 border-r">Department</th>
                      <th className="p-3 border-r">Leave Type</th>
                      <th className="p-3 border-r text-center">Transition</th>
                      <th className="p-3 border-r text-center">Unused Prev</th>
                      <th className="p-3 border-r text-center">Policy Cap</th>
                      <th className="p-3 border-r text-center">Carry-Over</th>
                      <th className="p-3 border-r text-center">Expired</th>
                      <th className="p-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportCarryOverRows.map((c) => (
                      <tr key={`rco_${c.employeeId}_${c.leaveTypeId}`} className="hover:bg-slate-50">
                        <td className="p-3 border-r font-mono font-bold text-primary-custom">{c.employeeId}</td>
                        <td className="p-3 border-r font-semibold">{c.employeeName}</td>
                        <td className="p-3 border-r text-slate-500">{c.departmentName}</td>
                        <td className="p-3 border-r font-bold text-sky-700">{c.leaveTypeName}</td>
                        <td className="p-3 border-r text-center">
                          {c.sourceLeaveYear} &rarr; {c.destinationLeaveYear}
                        </td>
                        <td className="p-3 border-r text-center">{c.unusedPreviousBalance} d</td>
                        <td className="p-3 border-r text-center">{c.maxPolicyLimit} d</td>
                        <td className="p-3 border-r text-center font-bold text-indigo-700">
                          {c.existingCarryOverRecord?.carryOverAmount ?? c.eligibleCarryOver} d
                        </td>
                        <td className="p-3 border-r text-center font-bold text-rose-600">
                          {c.existingCarryOverRecord?.expiredAmount ?? c.expiredAmount} d
                        </td>
                        <td className="p-3 text-center font-bold">{c.alreadyRecorded ? "Recorded" : "Eligible"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {reportType === "history" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase">
                      <th className="p-3 border-r">Leave Ref #</th>
                      <th className="p-3 border-r">Employee ID</th>
                      <th className="p-3 border-r">Employee Name</th>
                      <th className="p-3 border-r">Leave Type</th>
                      <th className="p-3 border-r">Start Date</th>
                      <th className="p-3 border-r">End Date</th>
                      <th className="p-3 border-r text-center">Days</th>
                      <th className="p-3 border-r">Recorded By</th>
                      <th className="p-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportHistoryLeaves.map((l) => {
                      const empName = employees.find((e) => e.employeeId === l.employeeId)?.fullName || l.employeeName || l.employeeId;
                      return (
                        <tr key={`rh_${l.id}`} className="hover:bg-slate-50">
                          <td className="p-3 border-r font-mono font-bold text-[#002B5B]">{l.leaveRefNo || l.id}</td>
                          <td className="p-3 border-r font-mono">{l.employeeId}</td>
                          <td className="p-3 border-r font-semibold">{empName}</td>
                          <td className="p-3 border-r font-bold text-sky-700">{l.leaveType}</td>
                          <td className="p-3 border-r">{l.startDate}</td>
                          <td className="p-3 border-r">{l.endDate}</td>
                          <td className="p-3 border-r text-center font-bold">{l.daysCount} d</td>
                          <td className="p-3 border-r text-slate-600">{l.recordedBy}</td>
                          <td className="p-3 text-center font-bold">{l.status}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}

              {reportType === "reconciliation" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase">
                      <th className="p-3 border-r text-center">Severity</th>
                      <th className="p-3 border-r">Issue Type</th>
                      <th className="p-3 border-r">Employee</th>
                      <th className="p-3 border-r">Leave Type</th>
                      <th className="p-3 border-r">Description</th>
                      <th className="p-3 border-r text-center">Expected</th>
                      <th className="p-3 text-center">Actual</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportReconciliation.issues.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-6 text-center text-emerald-700 font-bold">
                          No reconciliation discrepancies detected for {reportYearFilter}.
                        </td>
                      </tr>
                    ) : (
                      reportReconciliation.issues.map((i) => (
                        <tr key={`rrec_${i.id}`} className="hover:bg-slate-50">
                          <td className="p-3 border-r text-center font-bold">{i.severity}</td>
                          <td className="p-3 border-r font-mono text-[11px]">{i.issueType}</td>
                          <td className="p-3 border-r font-semibold">
                            {i.employeeName} ({i.employeeId})
                          </td>
                          <td className="p-3 border-r">{i.leaveTypeName}</td>
                          <td className="p-3 border-r">{i.description}</td>
                          <td className="p-3 border-r text-center">{i.expectedValue ?? "-"}</td>
                          <td className="p-3 text-center">{i.actualValue ?? "-"}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}

              {reportType === "expiration" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase">
                      <th className="p-3 border-r">Employee ID</th>
                      <th className="p-3 border-r">Employee Name</th>
                      <th className="p-3 border-r">Department</th>
                      <th className="p-3 border-r">Leave Type</th>
                      <th className="p-3 border-r text-center">Carry-Over</th>
                      <th className="p-3 border-r text-center">Expiry Date</th>
                      <th className="p-3 border-r text-center">Expired / Forfeited</th>
                      <th className="p-3 text-center">Expiring Unused</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportBalances.map((b) => (
                      <tr key={`rexp_${b.id}`} className="hover:bg-slate-50">
                        <td className="p-3 border-r font-mono font-bold text-primary-custom">{b.employeeId}</td>
                        <td className="p-3 border-r font-semibold">{b.employeeName || b.employeeId}</td>
                        <td className="p-3 border-r text-slate-500">{b.departmentName || "-"}</td>
                        <td className="p-3 border-r font-bold text-sky-700">{b.leaveTypeName}</td>
                        <td className="p-3 border-r text-center text-indigo-700 font-bold">{b.carriedForwardBalance} d</td>
                        <td className="p-3 border-r text-center">{b.expirationDate || "No Expiry"}</td>
                        <td className="p-3 border-r text-center text-rose-600 font-bold">{b.expiredLeave} d</td>
                        <td className="p-3 text-center text-amber-700 font-bold">{b.upcomingExpiringDays || 0} d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {reportType === "department" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase">
                      <th className="p-3 border-r">Dept Code</th>
                      <th className="p-3 border-r">Department Name</th>
                      <th className="p-3 border-r text-center">Staff</th>
                      <th className="p-3 border-r text-center">Transactions</th>
                      <th className="p-3 border-r text-center">Active</th>
                      <th className="p-3 border-r text-center">Completed</th>
                      <th className="p-3 text-center font-extrabold">Total Days Taken</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {departmentLeaveSummary.map((d) => (
                      <tr key={d.code} className="hover:bg-slate-50">
                        <td className="p-3 border-r font-bold text-primary-custom">{d.code}</td>
                        <td className="p-3 border-r font-semibold text-slate-800">{d.name}</td>
                        <td className="p-3 border-r text-center">{d.staffCount}</td>
                        <td className="p-3 border-r text-center font-bold">{d.totalTransactions}</td>
                        <td className="p-3 border-r text-center text-emerald-700 font-bold">{d.activeCount}</td>
                        <td className="p-3 border-r text-center text-blue-700 font-bold">{d.completedCount}</td>
                        <td className="p-3 text-center font-extrabold">{d.workingDays} d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {reportType === "multi_year" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                      <th className="p-2.5 border-r">Employee ID</th>
                      <th className="p-2.5 border-r">Employee Name</th>
                      <th className="p-2.5 border-r">Department</th>
                      <th className="p-2.5 border-r">Leave Type</th>
                      <th className="p-2.5 border-r text-center">Leave Year</th>
                      <th className="p-2.5 border-r text-center">Opening</th>
                      <th className="p-2.5 border-r text-center">Entitlement</th>
                      <th className="p-2.5 border-r text-center">Carry-Over</th>
                      <th className="p-2.5 border-r text-center">Credits</th>
                      <th className="p-2.5 border-r text-center">Total Available</th>
                      <th className="p-2.5 border-r text-center">Taken</th>
                      <th className="p-2.5 border-r text-center">Adjustments</th>
                      <th className="p-2.5 text-center font-extrabold">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {multiYearReportRows.map((b) => (
                      <tr key={`rmy_${b.id}_${b.leaveYear}`} className="hover:bg-slate-50">
                        <td className="p-2.5 border-r font-mono font-bold text-primary-custom">{b.employeeId}</td>
                        <td className="p-2.5 border-r font-semibold text-slate-800">{b.employeeName || b.employeeId}</td>
                        <td className="p-2.5 border-r text-slate-500">{b.departmentName || "-"}</td>
                        <td className="p-2.5 border-r font-bold text-sky-700">{b.leaveTypeName}</td>
                        <td className="p-2.5 border-r text-center font-bold text-[#002B5B]">{b.leaveYear}</td>
                        <td className="p-2.5 border-r text-center">{b.openingBalance} d</td>
                        <td className="p-2.5 border-r text-center">{b.annualEntitlement} d</td>
                        <td className="p-2.5 border-r text-center text-indigo-700 font-bold">{b.carriedForwardBalance} d</td>
                        <td className="p-2.5 border-r text-center text-emerald-700">{b.additionalCredits || 0} d</td>
                        <td className="p-2.5 border-r text-center font-bold">{b.totalAvailableLeave ?? 0} d</td>
                        <td className="p-2.5 border-r text-center text-rose-600 font-bold">{b.leaveUtilized} d</td>
                        <td className="p-2.5 border-r text-center text-amber-700">{b.leaveAdjustments || 0} d</td>
                        <td className="p-2.5 text-center font-extrabold text-emerald-700">{b.remainingBalance} d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {reportType === "import_history" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase whitespace-nowrap">
                      <th className="p-2.5 border-r">Batch ID</th>
                      <th className="p-2.5 border-r">Filename</th>
                      <th className="p-2.5 border-r">Imported By</th>
                      <th className="p-2.5 border-r">Date / Time</th>
                      <th className="p-2.5 border-r">Opening Mode</th>
                      <th className="p-2.5 border-r">Years Covered</th>
                      <th className="p-2.5 border-r text-center">Created</th>
                      <th className="p-2.5 border-r text-center">Updated</th>
                      <th className="p-2.5 border-r text-center">Skipped</th>
                      <th className="p-2.5 border-r text-center">Invalid</th>
                      <th className="p-2.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportImportLogs.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="p-6 text-center text-slate-400 font-medium">
                          No CSV leave import history records match the selected period.
                        </td>
                      </tr>
                    ) : (
                      reportImportLogs.map((l) => (
                        <tr key={`rih_${l.id}`} className="hover:bg-slate-50">
                          <td className="p-2.5 border-r font-mono font-bold text-[#002B5B]">{l.importBatchId}</td>
                          <td className="p-2.5 border-r font-semibold text-slate-800">{l.filename}</td>
                          <td className="p-2.5 border-r text-slate-600">{l.importedBy}</td>
                          <td className="p-2.5 border-r text-slate-500">{l.importedDate}</td>
                          <td className="p-2.5 border-r">
                            {l.openingBalanceInterpretation === "includes_carry_over"
                              ? "Includes Carry-Over"
                              : "Excludes Carry-Over"}
                          </td>
                          <td className="p-2.5 border-r font-bold text-sky-700">{(l.yearsCovered || []).join(", ") || "-"}</td>
                          <td className="p-2.5 border-r text-center font-bold text-emerald-700">{l.successfulRecords}</td>
                          <td className="p-2.5 border-r text-center font-bold text-indigo-700">{l.updatedRecords}</td>
                          <td className="p-2.5 border-r text-center text-amber-700">{l.skippedRecords}</td>
                          <td className="p-2.5 border-r text-center text-rose-700">{l.invalidRecords}</td>
                          <td className="p-2.5 text-center font-bold">{l.status}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL: APPROVE SINGLE CARRY-OVER           */}
      {/* ========================================== */}
      {coModalOpen && coCandidate && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-5 py-3.5 border-b flex justify-between items-center">
              <h3 className="font-extrabold text-xs uppercase tracking-wider">Approve Leave Carry-Over</h3>
              <button type="button" onClick={() => setCoModalOpen(false)} className="text-white/80 hover:text-white rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form noValidate onSubmit={handleSubmitSingleCarryOver} className="p-5 space-y-4">
              <ValidationSummary errors={coErrors} />
              <div className="p-3 bg-slate-50 border rounded-lg text-xs space-y-1">
                <p className="font-bold text-slate-800">
                  {coCandidate.employeeName} ({coCandidate.employeeId})
                </p>
                <p className="text-slate-600">
                  {coCandidate.leaveTypeName}: {coCandidate.sourceLeaveYear} &rarr; {coCandidate.destinationLeaveYear}
                </p>
                <p className="text-slate-600">
                  Unused Previous: <strong>{coCandidate.unusedPreviousBalance} d</strong> • Policy Cap:{" "}
                  <strong>{coCandidate.maxPolicyLimit} d</strong>
                </p>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Carry-Over Amount (Days) *</label>
                <input
                  type="number"
                  step="0.5"
                  value={coAmountInput}
                  onChange={(e) => {
                    setCoAmountInput(e.target.value);
                    setCoErrors({});
                  }}
                  className={fieldInputClass(Boolean(coErrors.coAmount), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                />
                <FormFieldError error={coErrors.coAmount} />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Approval Reference (Optional)</label>
                <input
                  type="text"
                  value={coApprovalRefInput}
                  onChange={(e) => setCoApprovalRefInput(e.target.value)}
                  placeholder="Memo / Decision Ref #"
                  className="w-full px-3 py-1.5 border rounded-lg text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Remarks (Optional)</label>
                <textarea
                  rows={2}
                  value={coRemarksInput}
                  onChange={(e) => setCoRemarksInput(e.target.value)}
                  className="w-full px-3 py-1.5 border rounded-lg text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setCoModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={coSaving}
                  className="px-3.5 py-1.5 text-xs font-extrabold text-white bg-primary-custom hover:opacity-95 rounded-lg flex items-center gap-1 disabled:opacity-50"
                >
                  <Save className="h-4 w-4 text-accent-custom" />
                  <span>{coSaving ? "Saving..." : "Approve & Record"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL: LEAVE TYPE CONFIGURATION            */}
      {/* ========================================== */}
      {typeModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-5 py-3.5 border-b flex justify-between items-center">
              <h3 className="font-extrabold text-xs uppercase tracking-wider">
                {editingType ? "Edit Leave Policy" : "Create New Leave Policy"}
              </h3>
              <button type="button" onClick={() => setTypeModalOpen(false)} className="text-white/80 hover:text-white rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form noValidate onSubmit={handleSaveTypeConfig} className="p-5 space-y-4">
              <ValidationSummary errors={ltErrors} />

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Policy Name *</label>
                  <input
                    type="text"
                    data-field="ltName"
                    value={ltName}
                    onChange={(e) => {
                      setLtName(e.target.value);
                      clearLtError("ltName");
                    }}
                    className={fieldInputClass(Boolean(ltErrors.ltName), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                  />
                  <FormFieldError error={ltErrors.ltName} />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Code *</label>
                  <input
                    type="text"
                    data-field="ltCode"
                    value={ltCode}
                    onChange={(e) => {
                      setLtCode(e.target.value);
                      clearLtError("ltCode");
                    }}
                    className={fieldInputClass(Boolean(ltErrors.ltCode), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold uppercase")}
                  />
                  <FormFieldError error={ltErrors.ltCode} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Annual Entitlement (Days) *</label>
                  <input
                    type="number"
                    data-field="ltEntitlement"
                    value={ltEntitlement}
                    onChange={(e) => {
                      setLtEntitlement(Number(e.target.value));
                      clearLtError("ltEntitlement");
                    }}
                    className={fieldInputClass(Boolean(ltErrors.ltEntitlement), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                  />
                  <FormFieldError error={ltErrors.ltEntitlement} />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Paid Status</label>
                  <select
                    value={ltPaid ? "Paid" : "Unpaid"}
                    onChange={(e) => setLtPaid(e.target.value === "Paid")}
                    className="w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                  >
                    <option value="Paid">Fully Paid Leave</option>
                    <option value="Unpaid">Unpaid Leave</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Accrual Policy</label>
                  <select
                    value={ltAccrual}
                    onChange={(e) => setLtAccrual(e.target.value as "Annual" | "Monthly" | "Immediate")}
                    className="w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                  >
                    <option value="Annual">Annual Upfront</option>
                    <option value="Monthly">Monthly Pro-Rata</option>
                    <option value="Immediate">Immediate Grant</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Carry Forward Eligibility</label>
                  <select
                    value={ltCarryEligible ? "Yes" : "No"}
                    onChange={(e) => setLtCarryEligible(e.target.value === "Yes")}
                    className="w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                  >
                    <option value="Yes">Eligible for Carry-Forward</option>
                    <option value="No">Not Eligible</option>
                  </select>
                </div>
              </div>

              {ltCarryEligible && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Max Carry Forward Days</label>
                    <input
                      type="number"
                      data-field="ltMaxCarry"
                      value={ltMaxCarry}
                      onChange={(e) => {
                        setLtMaxCarry(Number(e.target.value));
                        clearLtError("ltMaxCarry");
                      }}
                      className={fieldInputClass(Boolean(ltErrors.ltMaxCarry), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                    />
                    <FormFieldError error={ltErrors.ltMaxCarry} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Expiration Period (Months)</label>
                    <select
                      data-field="ltExpireMonths"
                      value={ltExpMonths}
                      onChange={(e) => {
                        setLtExpMonths(Number(e.target.value));
                        clearLtError("ltExpireMonths");
                      }}
                      className={fieldInputClass(Boolean(ltErrors.ltExpireMonths), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white")}
                    >
                      <option value={6}>6 Months</option>
                      <option value={12}>12 Months (1 Year)</option>
                      <option value={24}>24 Months (2 Years)</option>
                      <option value={0}>Never Expire</option>
                    </select>
                    <FormFieldError error={ltErrors.ltExpireMonths} />
                  </div>
                </div>
              )}

              <div className="flex items-center gap-4 pt-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700">
                  <input type="checkbox" checked={ltRequiresDoc} onChange={(e) => setLtRequiresDoc(e.target.checked)} />
                  <span>Requires Supporting Document</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setTypeModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-extrabold text-white bg-primary-custom hover:opacity-95 rounded-lg flex items-center gap-1"
                >
                  <Save className="h-4 w-4 text-accent-custom" /> Save Policy
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL: EDIT / CORRECT LEAVE RECORD         */}
      {/* ========================================== */}
      {editModalOpen && selectedLeave && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-5 py-3.5 border-b flex justify-between items-center">
              <h3 className="font-extrabold text-xs uppercase tracking-wider">
                Correct / Edit Leave Record ({selectedLeave.leaveRefNo || selectedLeave.id})
              </h3>
              <button type="button" onClick={() => setEditModalOpen(false)} className="text-white/80 hover:text-white rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form noValidate onSubmit={handleEditSubmit} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              <ValidationSummary errors={fieldErrors} message={formError} />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Employee</label>
                  <input
                    type="text"
                    readOnly
                    value={`${selectedEmployeeObj?.fullName || empIdInput} (${empIdInput})`}
                    className="w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-slate-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Leave Type *</label>
                  <select
                    data-field="leaveType"
                    value={leaveType}
                    onChange={(e) => setLeaveType(e.target.value)}
                    className="w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                  >
                    {activeLeaveTypes.map((lt) => (
                      <option key={lt.id} value={lt.name}>
                        {lt.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Leave Year *</label>
                  <select
                    value={leaveYearInput}
                    onChange={(e) => setLeaveYearInput(e.target.value)}
                    className="w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                  >
                    {availableYears.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Start Date *</label>
                  <input
                    type="date"
                    data-field="startDate"
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      clearFieldError("startDate");
                    }}
                    className={fieldInputClass(Boolean(fieldErrors.startDate), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                  />
                  <FormFieldError error={fieldErrors.startDate} />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">End Date *</label>
                  <input
                    type="date"
                    data-field="endDate"
                    value={endDate}
                    onChange={(e) => {
                      setEndDate(e.target.value);
                      clearFieldError("endDate");
                    }}
                    className={fieldInputClass(Boolean(fieldErrors.endDate), "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                  />
                  <FormFieldError error={fieldErrors.endDate} />
                </div>
              </div>

              <div className="flex items-center justify-between bg-slate-50 border rounded-lg p-3 text-xs">
                <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={isHalfDay} onChange={(e) => setIsHalfDay(e.target.checked)} />
                  <span>Half-Day</span>
                </label>
                <span className="font-extrabold text-[#002B5B]">Working Days: {effectiveDaysCount} d</span>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Reason / Remarks *</label>
                <textarea
                  rows={2}
                  data-field="reason"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    clearFieldError("reason");
                  }}
                  className={fieldInputClass(Boolean(fieldErrors.reason), "w-full px-3 py-1.5 border rounded-lg text-xs")}
                />
                <FormFieldError error={fieldErrors.reason} />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Record Status</label>
                <select
                  value={leaveStatus}
                  onChange={(e) => setLeaveStatus(e.target.value as "Active" | "Completed" | "Cancelled")}
                  className="w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                >
                  <option value="Active">Active</option>
                  <option value="Completed">Completed</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-3.5 py-1.5 text-xs font-extrabold text-white bg-primary-custom hover:opacity-95 rounded-lg flex items-center gap-1"
                >
                  <Save className="h-4 w-4 text-accent-custom" />
                  <span>{isSubmitting ? "Updating..." : "Update Leave"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmState && (
        <ConfirmDialog
          isOpen={confirmState.isOpen}
          title={confirmState.title}
          message={confirmState.message}
          confirmText={confirmState.confirmText}
          variant={confirmState.variant}
          onConfirm={confirmState.onConfirm}
          onCancel={() => setConfirmState(null)}
        />
      )}
    </div>
  );
}
