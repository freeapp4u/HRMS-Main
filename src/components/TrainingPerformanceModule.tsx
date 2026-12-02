import React, { useState, useMemo, useEffect } from "react";
import {
  User,
  Employee,
  Department,
  TrainingRecord,
  TrainingStatus,
  PerformanceEvaluation,
  HRRequest,
  ModulePermission,
  RolePermissions,
} from "../types";
import {
  Award,
  BookOpen,
  ClipboardCheck,
  Target,
  Send,
  Plus,
  Edit,
  Trash2,
  Search,
  Lock,
  AlertCircle,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Clock,
  FileSpreadsheet,
  X,
} from "lucide-react";
import {
  resolveOwnEmployeeRecord,
  getDepartmentHeadManagedDeptIds,
  assertEmployeeRecordAccess,
  UNAUTHORIZED_EMPLOYEE_RECORD_MSG,
} from "../utils/rbacUtils";
import { useToast, ConfirmDialog } from "./ui/ToastProvider";
import ReportPrintButton from "./reports/ReportPrintButton";
import ReportPDFExportButton from "./reports/ReportPDFExportButton";
import { formatReportDateTime, ReportExportPayload } from "../utils/reportBranding";

interface TrainingPerformanceModuleProps {
  currentUser: User | null;
  employees: Employee[];
  departments: Department[];
  trainingRecords: TrainingRecord[];
  performanceEvaluations: PerformanceEvaluation[];
  hrRequests: HRRequest[];
  permissions?: ModulePermission;
  rolePermissions?: RolePermissions;
  initialSubTab?: string;
  requestedEmployeeId?: string | null;
  cloudHydrating?: boolean;
  syncError?: string | null;
  onSubTabChange?: (subTab: string) => void;
  onAddTrainingRecord?: (rec: TrainingRecord) => Promise<boolean> | boolean;
  onUpdateTrainingRecord?: (rec: TrainingRecord) => Promise<boolean> | boolean;
  onDeleteTrainingRecord?: (id: string) => Promise<boolean> | boolean;
  onSavePerformanceEvaluation?: (ev: PerformanceEvaluation) => Promise<boolean> | boolean;
  onDeletePerformanceEvaluation?: (id: string) => Promise<boolean> | boolean;
  onSubmitHRRequest: (req: HRRequest) => Promise<boolean> | boolean;
  onReviewHRRequest?: (
    req: HRRequest,
    decision: "Approved" | "Rejected",
    comments: string
  ) => Promise<boolean> | boolean;
  onLogAction?: (module: string, action: string, record: string, details: string) => void;
}

const ESS_SUBTABS = [
  { id: "training_history", label: "Training History", icon: BookOpen },
  { id: "certificates", label: "Training Certificates", icon: Award },
  { id: "evaluations", label: "Performance Evaluations", icon: ClipboardCheck },
  { id: "development_plans", label: "Development Plans", icon: Target },
  { id: "training_requests", label: "Training Requests", icon: Send },
];

const HR_SUBTABS = [
  { id: "records", label: "Training Records", icon: BookOpen },
  { id: "evaluations", label: "Performance Evaluations", icon: ClipboardCheck },
  { id: "requests", label: "Training Requests", icon: Send },
];

export default function TrainingPerformanceModule({
  currentUser,
  employees,
  departments,
  trainingRecords,
  performanceEvaluations,
  hrRequests,
  permissions,
  rolePermissions,
  initialSubTab,
  requestedEmployeeId,
  cloudHydrating = false,
  syncError,
  onSubTabChange,
  onAddTrainingRecord,
  onUpdateTrainingRecord,
  onDeleteTrainingRecord,
  onSavePerformanceEvaluation,
  onDeletePerformanceEvaluation,
  onSubmitHRRequest,
  onReviewHRRequest,
  onLogAction,
}: TrainingPerformanceModuleProps) {
  const { showSuccess, showError } = useToast();
  const isEmployee = currentUser?.role === "Employee";
  const isDeptHead = currentUser?.role === "Department Head" || permissions?.dataScope === "team";

  const canCreate = !isEmployee && (permissions ? permissions.actions.create : currentUser?.role !== "Auditor");
  const canEdit = !isEmployee && (permissions ? permissions.actions.edit : currentUser?.role !== "Auditor");
  const canDelete =
    !isEmployee &&
    (permissions
      ? permissions.actions.delete
      : currentUser?.role === "Administrator" || currentUser?.role === "HR Officer");
  const canApprove =
    !isEmployee &&
    (permissions
      ? permissions.actions.approve
      : currentUser?.role === "Administrator" ||
        currentUser?.role === "HR Officer" ||
        currentUser?.role === "HR Manager");
  const canExport = !isEmployee && (permissions ? permissions.actions.export : true);
  const canPrint = !isEmployee && (permissions ? permissions.actions.print : canExport);

  const myEmployee = useMemo(
    () => resolveOwnEmployeeRecord(currentUser, employees),
    [currentUser, employees]
  );

  const isUnauthorizedTarget = Boolean(
    isEmployee && requestedEmployeeId && (!myEmployee || requestedEmployeeId !== myEmployee.employeeId)
  );

  const managedDeptIds = useMemo(
    () => (isDeptHead ? getDepartmentHeadManagedDeptIds(currentUser, departments, employees) : []),
    [isDeptHead, currentUser, departments, employees]
  );

  const availableTabs = useMemo(() => {
    const base = isEmployee ? ESS_SUBTABS : HR_SUBTABS;
    return base.filter((t) => !permissions || permissions.submenus?.[t.id] !== false);
  }, [isEmployee, permissions]);

  const [activeSubTab, setActiveSubTab] = useState<string>(() => {
    if (initialSubTab && availableTabs.some((t) => t.id === initialSubTab)) return initialSubTab;
    return availableTabs[0]?.id || (isEmployee ? "training_history" : "records");
  });

  useEffect(() => {
    if (initialSubTab && availableTabs.some((t) => t.id === initialSubTab)) {
      setActiveSubTab(initialSubTab);
    } else if (!availableTabs.some((t) => t.id === activeSubTab) && availableTabs[0]) {
      setActiveSubTab(availableTabs[0].id);
    }
  }, [initialSubTab, availableTabs]);

  const changeSubTab = (sub: string) => {
    setActiveSubTab(sub);
    onSubTabChange?.(sub);
  };

  // Strict ownership / team scope filter
  const isRecordInScope = (employeeId: string): boolean => {
    if (isEmployee) {
      return Boolean(myEmployee && employeeId === myEmployee.employeeId);
    }
    if (permissions?.dataScope === "own") {
      return Boolean(myEmployee && employeeId === myEmployee.employeeId);
    }
    if (isDeptHead && managedDeptIds.length > 0) {
      const emp = employees.find((e) => e.employeeId === employeeId);
      return Boolean(emp && managedDeptIds.includes(emp.departmentId));
    }
    return true;
  };

  const scopedEmployees = useMemo(
    () => employees.filter((e) => !e.isDeleted && isRecordInScope(e.employeeId)),
    [employees, isEmployee, myEmployee, isDeptHead, managedDeptIds, permissions?.dataScope]
  );

  const scopedTrainingRecords = useMemo(
    () =>
      trainingRecords
        .filter((t) => isRecordInScope(t.employeeId))
        .sort((a, b) => (b.startDate || "").localeCompare(a.startDate || "")),
    [trainingRecords, isEmployee, myEmployee, isDeptHead, managedDeptIds]
  );

  const scopedEvaluations = useMemo(
    () =>
      performanceEvaluations
        .filter((ev) => isRecordInScope(ev.employeeId) && (!isEmployee || ev.status !== "Draft"))
        .sort((a, b) => (b.evaluationDate || "").localeCompare(a.evaluationDate || "")),
    [performanceEvaluations, isEmployee, myEmployee, isDeptHead, managedDeptIds]
  );

  const scopedTrainingRequests = useMemo(
    () =>
      hrRequests
        .filter((r) => r.requestType === "training_request" && isRecordInScope(r.employeeId))
        .sort((a, b) => (b.submittedDate || "").localeCompare(a.submittedDate || "")),
    [hrRequests, isEmployee, myEmployee, isDeptHead, managedDeptIds]
  );

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  // Employee Training Request Form State
  const [reqTitle, setReqTitle] = useState("");
  const [reqProvider, setReqProvider] = useState("");
  const [reqMode, setReqMode] = useState<"In-Person" | "Online" | "Hybrid" | "Certification">("In-Person");
  const [reqPreferredDate, setReqPreferredDate] = useState("");
  const [reqCost, setReqCost] = useState("");
  const [reqJustification, setReqJustification] = useState("");
  const [reqSubmitting, setReqSubmitting] = useState(false);

  // HR Training Modal State
  const [trModalOpen, setTrModalOpen] = useState(false);
  const [editingTr, setEditingTr] = useState<TrainingRecord | null>(null);
  const [trEmpId, setTrEmpId] = useState("");
  const [trTitle, setTrTitle] = useState("");
  const [trProvider, setTrProvider] = useState("");
  const [trCategory, setTrCategory] = useState<TrainingRecord["category"]>("Technical");
  const [trMode, setTrMode] = useState<TrainingRecord["mode"]>("In-Person");
  const [trStartDate, setTrStartDate] = useState(new Date().toISOString().split("T")[0]);
  const [trEndDate, setTrEndDate] = useState(new Date().toISOString().split("T")[0]);
  const [trHours, setTrHours] = useState("8");
  const [trStatus, setTrStatus] = useState<TrainingStatus>("Completed");
  const [trCertTitle, setTrCertTitle] = useState("");
  const [trCertNumber, setTrCertNumber] = useState("");
  const [trCertUrl, setTrCertUrl] = useState("");
  const [trRemarks, setTrRemarks] = useState("");
  const [confirmDeleteTr, setConfirmDeleteTr] = useState<TrainingRecord | null>(null);

  // HR Evaluation Modal State
  const [evModalOpen, setEvModalOpen] = useState(false);
  const [editingEv, setEditingEv] = useState<PerformanceEvaluation | null>(null);
  const [evEmpId, setEvEmpId] = useState("");
  const [evPeriod, setEvPeriod] = useState("FY 2025/2026 Annual");
  const [evDate, setEvDate] = useState(new Date().toISOString().split("T")[0]);
  const [evScore, setEvScore] = useState("4.2");
  const [evMaxScore, setEvMaxScore] = useState("5");
  const [evRating, setEvRating] = useState<PerformanceEvaluation["ratingLabel"]>("Exceeds Expectations");
  const [evStrengths, setEvStrengths] = useState("");
  const [evImprovement, setEvImprovement] = useState("");
  const [evDevTitle, setEvDevTitle] = useState("");
  const [evDevGoals, setEvDevGoals] = useState("");
  const [evDevTarget, setEvDevTarget] = useState("");
  const [evDevStatus, setEvDevStatus] = useState<NonNullable<PerformanceEvaluation["developmentStatus"]>>("In Progress");
  const [evStatus, setEvStatus] = useState<PerformanceEvaluation["status"]>("Published");
  const [confirmDeleteEv, setConfirmDeleteEv] = useState<PerformanceEvaluation | null>(null);

  // HR Training Request Review Modal
  const [reviewingReq, setReviewingReq] = useState<HRRequest | null>(null);
  const [reviewComments, setReviewComments] = useState("");

  if (isUnauthorizedTarget) {
    return (
      <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 flex items-start gap-3 text-rose-800">
        <Lock className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
        <div>
          <h2 className="text-sm font-black">Access Restricted</h2>
          <p className="text-xs font-semibold mt-1">{UNAUTHORIZED_EMPLOYEE_RECORD_MSG}</p>
        </div>
      </div>
    );
  }

  if (isEmployee && !myEmployee) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-8 text-center space-y-2 max-w-lg mx-auto my-8">
        <AlertCircle className="h-8 w-8 text-amber-600 mx-auto" />
        <h2 className="text-sm font-extrabold text-amber-950">Employee Record Not Linked</h2>
        <p className="text-xs text-amber-800">
          {cloudHydrating
            ? "Loading your linked Employee Master profile..."
            : syncError ||
              "Your account is not linked to an active Employee Master record. Please contact Human Resources."}
        </p>
      </div>
    );
  }

  const openAddTraining = () => {
    setEditingTr(null);
    setTrEmpId(scopedEmployees[0]?.employeeId || "");
    setTrTitle("");
    setTrProvider("");
    setTrCategory("Technical");
    setTrMode("In-Person");
    const today = new Date().toISOString().split("T")[0];
    setTrStartDate(today);
    setTrEndDate(today);
    setTrHours("8");
    setTrStatus("Completed");
    setTrCertTitle("");
    setTrCertNumber("");
    setTrCertUrl("");
    setTrRemarks("");
    setTrModalOpen(true);
  };

  const openEditTraining = (rec: TrainingRecord) => {
    setEditingTr(rec);
    setTrEmpId(rec.employeeId);
    setTrTitle(rec.courseTitle);
    setTrProvider(rec.provider);
    setTrCategory(rec.category);
    setTrMode(rec.mode);
    setTrStartDate(rec.startDate);
    setTrEndDate(rec.endDate);
    setTrHours(String(rec.durationHours));
    setTrStatus(rec.status);
    setTrCertTitle(rec.certificateTitle || "");
    setTrCertNumber(rec.certificateNumber || "");
    setTrCertUrl(rec.certificateUrl || "");
    setTrRemarks(rec.remarks || "");
    setTrModalOpen(true);
  };

  const handleSaveTraining = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || isEmployee) return;
    if (!trEmpId || !trTitle.trim() || !trProvider.trim()) {
      showError("Employee, course title, and training provider are required.");
      return;
    }
    const access = assertEmployeeRecordAccess(
      currentUser,
      rolePermissions,
      "training",
      trEmpId,
      employees,
      departments
    );
    if (!access.allowed) {
      showError(access.message || UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return;
    }
    const targetEmp = employees.find((emp) => emp.employeeId === trEmpId);
    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const rec: TrainingRecord = {
      id: editingTr?.id || `TRN_${Date.now()}`,
      employeeId: trEmpId,
      employeeName: targetEmp?.fullName || editingTr?.employeeName || trEmpId,
      employeeEmail: targetEmp?.email?.trim().toLowerCase() || editingTr?.employeeEmail,
      ownerUid: targetEmp?.uid || editingTr?.ownerUid || undefined,
      courseTitle: trTitle.trim(),
      provider: trProvider.trim(),
      category: trCategory,
      mode: trMode,
      startDate: trStartDate,
      endDate: trEndDate,
      durationHours: Math.max(0, Number(trHours) || 0),
      status: trStatus,
      certificateTitle: trCertTitle.trim() || undefined,
      certificateNumber: trCertNumber.trim() || undefined,
      certificateUrl: trCertUrl.trim() || undefined,
      remarks: trRemarks.trim() || undefined,
      recordedBy: editingTr?.recordedBy || currentUser.email,
      createdDate: editingTr?.createdDate || nowStamp,
      updatedDate: nowStamp,
    };

    const ok = editingTr
      ? await onUpdateTrainingRecord?.(rec)
      : await onAddTrainingRecord?.(rec);
    if (ok !== false) {
      showSuccess(editingTr ? "Training record updated." : "Training record added.");
      setTrModalOpen(false);
    }
  };

  const openAddEvaluation = () => {
    setEditingEv(null);
    setEvEmpId(scopedEmployees[0]?.employeeId || "");
    setEvPeriod("FY 2025/2026 Annual");
    setEvDate(new Date().toISOString().split("T")[0]);
    setEvScore("4.2");
    setEvMaxScore("5");
    setEvRating("Exceeds Expectations");
    setEvStrengths("");
    setEvImprovement("");
    setEvDevTitle("");
    setEvDevGoals("");
    setEvDevTarget("");
    setEvDevStatus("In Progress");
    setEvStatus("Published");
    setEvModalOpen(true);
  };

  const openEditEvaluation = (ev: PerformanceEvaluation) => {
    setEditingEv(ev);
    setEvEmpId(ev.employeeId);
    setEvPeriod(ev.reviewPeriod);
    setEvDate(ev.evaluationDate);
    setEvScore(String(ev.overallScore));
    setEvMaxScore(String(ev.maxScore));
    setEvRating(ev.ratingLabel);
    setEvStrengths(ev.keyStrengths);
    setEvImprovement(ev.areasForImprovement || "");
    setEvDevTitle(ev.developmentPlanTitle || "");
    setEvDevGoals((ev.developmentGoals || []).join("\n"));
    setEvDevTarget(ev.developmentTargetDate || "");
    setEvDevStatus(ev.developmentStatus || "In Progress");
    setEvStatus(ev.status);
    setEvModalOpen(true);
  };

  const handleSaveEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || isEmployee) return;
    if (!evEmpId || !evPeriod.trim() || !evStrengths.trim()) {
      showError("Employee, review period, and key strengths are required.");
      return;
    }
    const access = assertEmployeeRecordAccess(
      currentUser,
      rolePermissions,
      "training",
      evEmpId,
      employees,
      departments
    );
    if (!access.allowed) {
      showError(access.message || UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return;
    }
    const targetEmp = employees.find((emp) => emp.employeeId === evEmpId);
    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const evObj: PerformanceEvaluation = {
      id: editingEv?.id || `EVAL_${Date.now()}`,
      employeeId: evEmpId,
      employeeName: targetEmp?.fullName || editingEv?.employeeName || evEmpId,
      employeeEmail: targetEmp?.email?.trim().toLowerCase() || editingEv?.employeeEmail,
      ownerUid: targetEmp?.uid || editingEv?.ownerUid || undefined,
      reviewPeriod: evPeriod.trim(),
      evaluationDate: evDate,
      reviewerName: editingEv?.reviewerName || currentUser.fullName,
      reviewerRole: editingEv?.reviewerRole || currentUser.role,
      overallScore: Number(evScore) || 0,
      maxScore: Math.max(1, Number(evMaxScore) || 5),
      ratingLabel: evRating,
      keyStrengths: evStrengths.trim(),
      areasForImprovement: evImprovement.trim() || undefined,
      developmentPlanTitle: evDevTitle.trim() || undefined,
      developmentGoals: evDevGoals
        .split(/\r?\n/)
        .map((g) => g.trim())
        .filter(Boolean),
      developmentTargetDate: evDevTarget || undefined,
      developmentStatus: evDevStatus,
      status: evStatus,
      recordedBy: editingEv?.recordedBy || currentUser.email,
      createdDate: editingEv?.createdDate || nowStamp,
      updatedDate: nowStamp,
    };

    const ok = await onSavePerformanceEvaluation?.(evObj);
    if (ok !== false) {
      showSuccess(editingEv ? "Evaluation updated." : "Performance evaluation saved.");
      setEvModalOpen(false);
    }
  };

  const handleSubmitTrainingRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !myEmployee || reqSubmitting) return;
    if (!reqTitle.trim() || !reqJustification.trim()) {
      showError("Course title and business justification are required.");
      return;
    }
    setReqSubmitting(true);
    try {
      const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
      const req: HRRequest = {
        id: `HRQ_${Date.now()}`,
        employeeId: myEmployee.employeeId,
        employeeName: myEmployee.fullName,
        employeeEmail: myEmployee.email.trim().toLowerCase(),
        departmentId: myEmployee.departmentId,
        ownerUid: currentUser.id,
        requestType: "training_request",
        category: "Training & Development Request",
        subject: `Training Request: ${reqTitle.trim()}`,
        description: reqJustification.trim(),
        trainingRequest: {
          courseTitle: reqTitle.trim(),
          provider: reqProvider.trim() || undefined,
          preferredDate: reqPreferredDate || undefined,
          estimatedCostETB: reqCost ? Number(reqCost) : undefined,
          trainingMode: reqMode,
          justification: reqJustification.trim(),
        },
        status: "Pending",
        submittedDate: nowStamp,
        updatedDate: nowStamp,
      };
      const ok = await onSubmitHRRequest(req);
      if (ok) {
        showSuccess("Training request submitted to Human Resources.");
        setReqTitle("");
        setReqProvider("");
        setReqPreferredDate("");
        setReqCost("");
        setReqJustification("");
      }
    } finally {
      setReqSubmitting(false);
    }
  };

  const filteredTrainings = scopedTrainingRecords.filter((t) => {
    const q = searchTerm.trim().toLowerCase();
    const matchQ =
      !q ||
      t.courseTitle.toLowerCase().includes(q) ||
      t.provider.toLowerCase().includes(q) ||
      t.employeeName.toLowerCase().includes(q) ||
      t.employeeId.toLowerCase().includes(q);
    const matchStatus = !statusFilter || t.status === statusFilter;
    return matchQ && matchStatus;
  });

  const certificatesList = scopedTrainingRecords.filter(
    (t) => Boolean(t.certificateTitle || t.certificateNumber || t.certificateUrl) || t.status === "Completed"
  );

  const buildTrainingReportPayload = (): ReportExportPayload => ({
    reportTitle: "Employee Training & Development Report",
    filePrefix: "Training_Report",
    reportSubtitle: `${isEmployee ? `Personal Training Record — ${myEmployee?.fullName}` : "Scoped Training & Certification Registry"}`,
    generatedAt: formatReportDateTime(),
    generatedBy: currentUser?.fullName || currentUser?.email,
    orientation: "landscape",
    summaryMetrics: [
      { label: "Total Programs", value: `${filteredTrainings.length}` },
      {
        label: "Completed",
        value: `${filteredTrainings.filter((t) => t.status === "Completed").length}`,
      },
      {
        label: "Total Hours",
        value: `${filteredTrainings.reduce((s, t) => s + (t.durationHours || 0), 0)} hrs`,
      },
    ],
    columns: [
      { header: "Employee ID" },
      { header: "Employee Name" },
      { header: "Course Title" },
      { header: "Provider" },
      { header: "Category" },
      { header: "Dates" },
      { header: "Hours", align: "right" },
      { header: "Status", align: "center" },
    ],
    rows: filteredTrainings.map((t) => [
      t.employeeId,
      t.employeeName,
      t.courseTitle,
      t.provider,
      t.category,
      `${t.startDate} to ${t.endDate}`,
      `${t.durationHours}`,
      t.status,
    ]),
  });

  const handleExportTrainingCSV = () => {
    let csv =
      "data:text/csv;charset=utf-8,Employee ID,Employee Name,Course Title,Provider,Category,Mode,Start Date,End Date,Hours,Status\r\n";
    filteredTrainings.forEach((t) => {
      csv += `"${t.employeeId}","${t.employeeName}","${t.courseTitle}","${t.provider}","${t.category}","${t.mode}","${t.startDate}","${t.endDate}","${t.durationHours}","${t.status}"\r\n`;
    });
    const link = document.createElement("a");
    link.setAttribute("href", encodeURI(csv));
    link.setAttribute("download", "ethiore_training_records.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    onLogAction?.("Training", "Export Training CSV", `${filteredTrainings.length} Records`, "Exported scoped training CSV");
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-indigo-50 rounded-lg border border-indigo-200 text-indigo-600">
              <Award className="h-5 w-5" />
            </span>
            <h1 className="text-lg font-extrabold text-slate-800 tracking-tight">
              {isEmployee ? "My Training & Performance" : "Training & Performance Management"}
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {isEmployee
              ? `View training programs, certificates, performance evaluations, and development goals for ${myEmployee?.fullName} (${myEmployee?.employeeId}).`
              : "Manage employee training records, certifications, performance appraisals, and training approval requests."}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isEmployee ? (
            <span className="bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[10px] uppercase px-2.5 py-1 rounded-full flex items-center gap-1">
              <Lock className="h-3.5 w-3.5 text-amber-600" />
              <span>Read-Only Records</span>
            </span>
          ) : (
            <>
              {canCreate && activeSubTab === "records" && (
                <button
                  type="button"
                  onClick={openAddTraining}
                  className="px-3.5 py-1.5 bg-primary-custom hover:opacity-95 text-white text-xs font-bold rounded-lg flex items-center gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5 text-accent-custom" />
                  <span>Add Training Record</span>
                </button>
              )}
              {canCreate && activeSubTab === "evaluations" && (
                <button
                  type="button"
                  onClick={openAddEvaluation}
                  className="px-3.5 py-1.5 bg-primary-custom hover:opacity-95 text-white text-xs font-bold rounded-lg flex items-center gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5 text-accent-custom" />
                  <span>Add Performance Evaluation</span>
                </button>
              )}
              {canExport && activeSubTab === "records" && (
                <>
                  <button
                    type="button"
                    onClick={handleExportTrainingCSV}
                    className="px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-lg flex items-center gap-1.5"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Export CSV</span>
                  </button>
                  <ReportPDFExportButton reportData={buildTrainingReportPayload} />
                </>
              )}
              {canPrint && activeSubTab === "records" && (
                <ReportPrintButton printData={buildTrainingReportPayload} />
              )}
            </>
          )}
        </div>
      </div>

      {syncError && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Firestore Sync Notice</p>
            <p className="text-[11px] mt-0.5">{syncError}</p>
          </div>
        </div>
      )}

      {/* Subtab Pills */}
      <div className="flex flex-wrap gap-2">
        {availableTabs.map((t) => {
          const Icon = t.icon;
          const active = activeSubTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => changeSubTab(t.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-colors ${
                active
                  ? "bg-primary-custom text-white border-primary-custom"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. TRAINING HISTORY / RECORDS */}
      {(activeSubTab === "training_history" || activeSubTab === "records") && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3 justify-between">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search course, provider, employee..."
                className="w-full pl-9 pr-3 py-1.5 border rounded-lg text-xs"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold"
            >
              <option value="">All Statuses</option>
              <option value="Scheduled">Scheduled</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase">
                    {!isEmployee && <th className="px-4 py-3">Employee</th>}
                    <th className="px-4 py-3">Course Title &amp; Provider</th>
                    <th className="px-4 py-3">Category &amp; Mode</th>
                    <th className="px-4 py-3">Dates &amp; Hours</th>
                    <th className="px-4 py-3">Status</th>
                    {!isEmployee && (canEdit || canDelete) && <th className="px-4 py-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTrainings.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-400">
                        No training records found.
                      </td>
                    </tr>
                  ) : (
                    filteredTrainings.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50/50">
                        {!isEmployee && (
                          <td className="px-4 py-3">
                            <span className="font-bold text-slate-800 block">{t.employeeName}</span>
                            <span className="text-[10px] font-bold text-primary-custom">{t.employeeId}</span>
                          </td>
                        )}
                        <td className="px-4 py-3">
                          <span className="font-bold text-slate-800 block">{t.courseTitle}</span>
                          <span className="text-[11px] text-slate-500">{t.provider}</span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-semibold text-slate-700 block">{t.category}</span>
                          <span className="text-[10px] text-slate-400">{t.mode}</span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-semibold text-slate-700 block">
                            {t.startDate} – {t.endDate}
                          </span>
                          <span className="text-[10px] text-slate-400">{t.durationHours} hrs</span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              t.status === "Completed"
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : t.status === "In Progress"
                                ? "bg-sky-50 text-sky-700 border border-sky-200"
                                : t.status === "Cancelled"
                                ? "bg-rose-50 text-rose-700 border border-rose-200"
                                : "bg-amber-50 text-amber-700 border border-amber-200"
                            }`}
                          >
                            {t.status}
                          </span>
                        </td>
                        {!isEmployee && (canEdit || canDelete) && (
                          <td className="px-4 py-3 text-right space-x-1">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openEditTraining(t)}
                                className="p-1.5 text-slate-500 hover:text-primary-custom border rounded bg-white"
                                title="Edit training record"
                              >
                                <Edit className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTr(t)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 border rounded bg-white"
                                title="Delete training record"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 2. TRAINING CERTIFICATES */}
      {activeSubTab === "certificates" && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-extrabold text-slate-800">My Training Certificates</h2>
          {certificatesList.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              No completed training certificates recorded on your profile yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {certificatesList.map((cert) => (
                <div key={cert.id} className="p-4 border border-slate-200 rounded-xl bg-slate-50 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-extrabold text-slate-800">
                        {cert.certificateTitle || cert.courseTitle}
                      </p>
                      <p className="text-[11px] text-slate-500">{cert.provider}</p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                      {cert.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 space-y-0.5">
                    {cert.certificateNumber && <p>Certificate #: {cert.certificateNumber}</p>}
                    <p>Completion Date: {cert.certificateIssuedDate || cert.endDate}</p>
                    {cert.certificateExpiryDate && <p>Valid Until: {cert.certificateExpiryDate}</p>}
                  </div>
                  {cert.certificateUrl && (
                    <a
                      href={cert.certificateUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-bold text-primary-custom hover:underline pt-1"
                    >
                      Open Certificate <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. PERFORMANCE EVALUATIONS */}
      {activeSubTab === "evaluations" && (
        <div className="space-y-4">
          {scopedEvaluations.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-400">
              No performance evaluations recorded yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {scopedEvaluations.map((ev) => (
                <div key={ev.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-2xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-800">
                        {ev.reviewPeriod} {!isEmployee && `— ${ev.employeeName} (${ev.employeeId})`}
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Evaluated on {ev.evaluationDate} by {ev.reviewerName}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-extrabold">
                        Score: {ev.overallScore} / {ev.maxScore} ({ev.ratingLabel})
                      </span>
                      {!isEmployee && canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditEvaluation(ev)}
                          className="p-1.5 border rounded bg-white text-slate-500 hover:text-primary-custom"
                        >
                          <Edit className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {!isEmployee && canDelete && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteEv(ev)}
                          className="p-1.5 border rounded bg-white text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Key Strengths</span>
                      <p className="text-slate-700 mt-1">{ev.keyStrengths}</p>
                    </div>
                    {ev.areasForImprovement && (
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          Areas for Improvement
                        </span>
                        <p className="text-slate-700 mt-1">{ev.areasForImprovement}</p>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. DEVELOPMENT PLANS (ESS) */}
      {activeSubTab === "development_plans" && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-extrabold text-slate-800">My Development Plans</h2>
          {scopedEvaluations.filter((ev) => ev.developmentPlanTitle || (ev.developmentGoals && ev.developmentGoals.length > 0)).length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              No individual development plans assigned from your performance reviews yet.
            </p>
          ) : (
            <div className="space-y-4">
              {scopedEvaluations
                .filter((ev) => ev.developmentPlanTitle || (ev.developmentGoals && ev.developmentGoals.length > 0))
                .map((ev) => (
                  <div key={ev.id} className="p-4 border border-slate-200 rounded-xl bg-slate-50 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-extrabold text-slate-800">
                          {ev.developmentPlanTitle || `Development Plan (${ev.reviewPeriod})`}
                        </p>
                        {ev.developmentTargetDate && (
                          <p className="text-[11px] text-slate-500">Target Date: {ev.developmentTargetDate}</p>
                        )}
                      </div>
                      <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold">
                        {ev.developmentStatus || "In Progress"}
                      </span>
                    </div>
                    {ev.developmentGoals && ev.developmentGoals.length > 0 && (
                      <ul className="list-disc pl-5 text-xs text-slate-700 space-y-1">
                        {ev.developmentGoals.map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* 5. TRAINING REQUESTS (ESS submit + list / HR review queue) */}
      {(activeSubTab === "training_requests" || activeSubTab === "requests") && (
        <div className="space-y-6">
          {isEmployee && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-3xl">
              <h2 className="text-sm font-extrabold text-slate-800">Request Training / Certification</h2>
              <form onSubmit={handleSubmitTrainingRequest} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Course / Program Title *</label>
                    <input
                      type="text"
                      value={reqTitle}
                      onChange={(e) => setReqTitle(e.target.value)}
                      required
                      className="w-full px-3 py-2 border rounded-lg text-xs"
                      placeholder="e.g., IFRS 17 Reinsurance Accounting"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Training Provider</label>
                    <input
                      type="text"
                      value={reqProvider}
                      onChange={(e) => setReqProvider(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs"
                      placeholder="Institute or organization"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Delivery Mode</label>
                    <select
                      value={reqMode}
                      onChange={(e) => setReqMode(e.target.value as any)}
                      className="w-full px-3 py-2 border rounded-lg text-xs bg-white"
                    >
                      <option value="In-Person">In-Person</option>
                      <option value="Online">Online</option>
                      <option value="Hybrid">Hybrid</option>
                      <option value="Certification">Certification</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Preferred Start Date</label>
                    <input
                      type="date"
                      value={reqPreferredDate}
                      onChange={(e) => setReqPreferredDate(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Estimated Cost (ETB)</label>
                    <input
                      type="number"
                      min="0"
                      value={reqCost}
                      onChange={(e) => setReqCost(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Business Justification *</label>
                  <textarea
                    rows={3}
                    value={reqJustification}
                    onChange={(e) => setReqJustification(e.target.value)}
                    required
                    className="w-full px-3 py-2 border rounded-lg text-xs"
                    placeholder="Explain how this training supports your role at Ethiopian Reinsurance..."
                  />
                </div>
                <button
                  type="submit"
                  disabled={reqSubmitting}
                  className="px-4 py-2 bg-primary-custom hover:opacity-95 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{reqSubmitting ? "Submitting..." : "Submit Training Request"}</span>
                </button>
              </form>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-extrabold text-slate-800">
              {isEmployee ? "My Training Requests" : "Employee Training Requests"}
            </h2>
            {scopedTrainingRequests.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">No training requests found.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {scopedTrainingRequests.map((r) => (
                  <div key={r.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-800">{r.subject}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 ${
                            r.status === "Approved"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : r.status === "Rejected"
                              ? "bg-rose-50 text-rose-700 border border-rose-200"
                              : r.status === "Cancelled"
                              ? "bg-slate-100 text-slate-600"
                              : "bg-amber-50 text-amber-700 border border-amber-200"
                          }`}
                        >
                          {r.status === "Approved" ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : r.status === "Rejected" ? (
                            <XCircle className="h-3 w-3" />
                          ) : (
                            <Clock className="h-3 w-3" />
                          )}
                          {r.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {!isEmployee && `${r.employeeName} (${r.employeeId}) • `}
                        Submitted: {r.submittedDate}
                        {r.trainingRequest?.provider ? ` • Provider: ${r.trainingRequest.provider}` : ""}
                      </p>
                      <p className="text-xs text-slate-600">{r.description}</p>
                      {r.reviewComments && (
                        <p className="text-[11px] text-slate-600 italic">HR Decision Note: {r.reviewComments}</p>
                      )}
                    </div>
                    {!isEmployee && canApprove && r.status === "Pending" && onReviewHRRequest && (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewingReq(r);
                          setReviewComments("");
                        }}
                        className="px-3 py-1.5 bg-primary-custom text-white rounded-lg text-xs font-bold shrink-0"
                      >
                        Review &amp; Decide
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* HR Modal: Add/Edit Training Record */}
      {trModalOpen && !isEmployee && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full overflow-hidden">
            <div className="bg-primary-custom text-white px-5 py-3.5 flex justify-between items-center">
              <h3 className="text-xs font-extrabold uppercase tracking-wider">
                {editingTr ? "Edit Training Record" : "Add Training Record"}
              </h3>
              <button type="button" onClick={() => setTrModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveTraining} className="p-5 space-y-3 max-h-[82vh] overflow-y-auto text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Employee *</label>
                <select
                  value={trEmpId}
                  onChange={(e) => setTrEmpId(e.target.value)}
                  disabled={Boolean(editingTr)}
                  required
                  className="w-full px-3 py-1.5 border rounded-lg bg-white"
                >
                  <option value="">-- Select Employee --</option>
                  {scopedEmployees.map((emp) => (
                    <option key={emp.employeeId} value={emp.employeeId}>
                      {emp.fullName} ({emp.employeeId})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Course Title *</label>
                  <input
                    type="text"
                    value={trTitle}
                    onChange={(e) => setTrTitle(e.target.value)}
                    required
                    className="w-full px-3 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Provider *</label>
                  <input
                    type="text"
                    value={trProvider}
                    onChange={(e) => setTrProvider(e.target.value)}
                    required
                    className="w-full px-3 py-1.5 border rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Category</label>
                  <select
                    value={trCategory}
                    onChange={(e) => setTrCategory(e.target.value as any)}
                    className="w-full px-2 py-1.5 border rounded-lg bg-white"
                  >
                    <option value="Technical">Technical</option>
                    <option value="Leadership">Leadership</option>
                    <option value="Compliance">Compliance</option>
                    <option value="Reinsurance">Reinsurance</option>
                    <option value="Professional Certification">Certification</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Mode</label>
                  <select
                    value={trMode}
                    onChange={(e) => setTrMode(e.target.value as any)}
                    className="w-full px-2 py-1.5 border rounded-lg bg-white"
                  >
                    <option value="In-Person">In-Person</option>
                    <option value="Online">Online</option>
                    <option value="Hybrid">Hybrid</option>
                    <option value="Certification">Certification</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Status</label>
                  <select
                    value={trStatus}
                    onChange={(e) => setTrStatus(e.target.value as TrainingStatus)}
                    className="w-full px-2 py-1.5 border rounded-lg bg-white"
                  >
                    <option value="Scheduled">Scheduled</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Completed">Completed</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Start Date</label>
                  <input
                    type="date"
                    value={trStartDate}
                    onChange={(e) => setTrStartDate(e.target.value)}
                    className="w-full px-2 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">End Date</label>
                  <input
                    type="date"
                    value={trEndDate}
                    onChange={(e) => setTrEndDate(e.target.value)}
                    className="w-full px-2 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Hours</label>
                  <input
                    type="number"
                    min="0"
                    value={trHours}
                    onChange={(e) => setTrHours(e.target.value)}
                    className="w-full px-2 py-1.5 border rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Certificate Title</label>
                  <input
                    type="text"
                    value={trCertTitle}
                    onChange={(e) => setTrCertTitle(e.target.value)}
                    className="w-full px-3 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Certificate #</label>
                  <input
                    type="text"
                    value={trCertNumber}
                    onChange={(e) => setTrCertNumber(e.target.value)}
                    className="w-full px-3 py-1.5 border rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTrModalOpen(false)}
                  className="px-3.5 py-1.5 border rounded-lg font-bold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-primary-custom text-white rounded-lg font-bold"
                >
                  Save Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* HR Modal: Add/Edit Performance Evaluation */}
      {evModalOpen && !isEmployee && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full overflow-hidden">
            <div className="bg-primary-custom text-white px-5 py-3.5 flex justify-between items-center">
              <h3 className="text-xs font-extrabold uppercase tracking-wider">
                {editingEv ? "Edit Performance Evaluation" : "Add Performance Evaluation"}
              </h3>
              <button type="button" onClick={() => setEvModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEvaluation} className="p-5 space-y-3 max-h-[82vh] overflow-y-auto text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Employee *</label>
                <select
                  value={evEmpId}
                  onChange={(e) => setEvEmpId(e.target.value)}
                  disabled={Boolean(editingEv)}
                  required
                  className="w-full px-3 py-1.5 border rounded-lg bg-white"
                >
                  <option value="">-- Select Employee --</option>
                  {scopedEmployees.map((emp) => (
                    <option key={emp.employeeId} value={emp.employeeId}>
                      {emp.fullName} ({emp.employeeId})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Review Period *</label>
                  <input
                    type="text"
                    value={evPeriod}
                    onChange={(e) => setEvPeriod(e.target.value)}
                    required
                    className="w-full px-3 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Evaluation Date</label>
                  <input
                    type="date"
                    value={evDate}
                    onChange={(e) => setEvDate(e.target.value)}
                    className="w-full px-3 py-1.5 border rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Score</label>
                  <input
                    type="number"
                    step="0.1"
                    value={evScore}
                    onChange={(e) => setEvScore(e.target.value)}
                    className="w-full px-2 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Max Score</label>
                  <input
                    type="number"
                    value={evMaxScore}
                    onChange={(e) => setEvMaxScore(e.target.value)}
                    className="w-full px-2 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Rating</label>
                  <select
                    value={evRating}
                    onChange={(e) => setEvRating(e.target.value as any)}
                    className="w-full px-2 py-1.5 border rounded-lg bg-white"
                  >
                    <option value="Outstanding">Outstanding</option>
                    <option value="Exceeds Expectations">Exceeds Expectations</option>
                    <option value="Meets Expectations">Meets Expectations</option>
                    <option value="Needs Improvement">Needs Improvement</option>
                    <option value="Unsatisfactory">Unsatisfactory</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Key Strengths *</label>
                <textarea
                  rows={2}
                  value={evStrengths}
                  onChange={(e) => setEvStrengths(e.target.value)}
                  required
                  className="w-full px-3 py-1.5 border rounded-lg"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Development Goals (one per line)</label>
                <textarea
                  rows={2}
                  value={evDevGoals}
                  onChange={(e) => setEvDevGoals(e.target.value)}
                  className="w-full px-3 py-1.5 border rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Plan Title</label>
                  <input
                    type="text"
                    value={evDevTitle}
                    onChange={(e) => setEvDevTitle(e.target.value)}
                    className="w-full px-3 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Publication Status</label>
                  <select
                    value={evStatus}
                    onChange={(e) => setEvStatus(e.target.value as any)}
                    className="w-full px-2 py-1.5 border rounded-lg bg-white"
                  >
                    <option value="Published">Published</option>
                    <option value="Draft">Draft</option>
                    <option value="Acknowledged">Acknowledged</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEvModalOpen(false)}
                  className="px-3.5 py-1.5 border rounded-lg font-bold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-primary-custom text-white rounded-lg font-bold"
                >
                  Save Evaluation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* HR Modal: Review Training Request */}
      {reviewingReq && onReviewHRRequest && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-5 space-y-4 text-xs">
            <h3 className="font-extrabold text-sm text-slate-800">{reviewingReq.subject}</h3>
            <p className="text-slate-600">{reviewingReq.description}</p>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Decision Comments</label>
              <textarea
                rows={3}
                value={reviewComments}
                onChange={(e) => setReviewComments(e.target.value)}
                className="w-full px-3 py-1.5 border rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewingReq(null)}
                className="px-3 py-1.5 border rounded-lg font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onReviewHRRequest(reviewingReq, "Rejected", reviewComments);
                  setReviewingReq(null);
                }}
                className="px-3 py-1.5 bg-rose-600 text-white rounded-lg font-bold"
              >
                Reject
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onReviewHRRequest(reviewingReq, "Approved", reviewComments);
                  setReviewingReq(null);
                }}
                className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg font-bold"
              >
                Approve
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmDeleteTr)}
        title="Delete Training Record"
        message={`Delete training record "${confirmDeleteTr?.courseTitle}"?`}
        confirmText="Delete"
        variant="danger"
        onConfirm={() => {
          if (confirmDeleteTr) onDeleteTrainingRecord?.(confirmDeleteTr.id);
          setConfirmDeleteTr(null);
        }}
        onCancel={() => setConfirmDeleteTr(null)}
      />

      <ConfirmDialog
        isOpen={Boolean(confirmDeleteEv)}
        title="Delete Performance Evaluation"
        message={`Delete evaluation "${confirmDeleteEv?.reviewPeriod}"?`}
        confirmText="Delete"
        variant="danger"
        onConfirm={() => {
          if (confirmDeleteEv) onDeletePerformanceEvaluation?.(confirmDeleteEv.id);
          setConfirmDeleteEv(null);
        }}
        onCancel={() => setConfirmDeleteEv(null)}
      />
    </div>
  );
}
