import React, { useState, useMemo, useEffect } from "react";
import {
  Department,
  Employee,
  EmployeeSalaryStructure,
  SalaryAdjustmentDocument,
  SalaryAdjustmentRequest,
  SalaryAdjustmentType,
  User,
} from "../../types";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Edit,
  Eye,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { uploadFileToStorage } from "../../firebase";
import {
  computeSalaryAdjustmentDelta,
  VALID_SALARY_ADJUSTMENT_TYPES,
  validateDocumentUpload,
  validateSalaryAdjustmentForm,
  focusFirstInvalidField,
  sanitizeEmployeeDocId,
} from "../../utils/validation";
import {
  canUserApproveSalaryAdjustment,
  canUserInitiateSalaryAdjustment,
  isSalaryAdjustmentDue,
  todayIsoDate,
} from "../../utils/salaryAdjustmentService";
import { FormFieldError, ValidationSummary, fieldInputClass } from "../ui/FormFeedback";
import { useToast } from "../ui/ToastProvider";

interface SalaryAdjustmentPanelProps {
  employees: Employee[];
  departments: Department[];
  salaryStructures: EmployeeSalaryStructure[];
  salaryAdjustments: SalaryAdjustmentRequest[];
  currentUser: User | null;
  canCreate: boolean;
  canEdit: boolean;
  canApprove: boolean;
  preselectedEmployeeId?: string | null;
  onClearPreselectedEmployee?: () => void;
  onSaveAdjustment: (input: {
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
  }) => Promise<{ ok: boolean; error?: string }>;
  onReviewAdjustment: (input: {
    adjustment: SalaryAdjustmentRequest;
    decision: "Approved" | "Rejected" | "Cancelled";
    comments: string;
  }) => Promise<{ ok: boolean; alreadyProcessed?: boolean; adjustment?: SalaryAdjustmentRequest; error?: string }>;
  onRetryAdjustment: (adjustment: SalaryAdjustmentRequest) => Promise<{ ok: boolean; error?: string }>;
  onRunScheduledAdjustments: () => Promise<{ appliedCount: number; failedCount: number }>;
}

export default function SalaryAdjustmentPanel({
  employees,
  departments,
  salaryStructures,
  salaryAdjustments,
  currentUser,
  canCreate,
  canEdit,
  canApprove,
  preselectedEmployeeId,
  onClearPreselectedEmployee,
  onSaveAdjustment,
  onReviewAdjustment,
  onRetryAdjustment,
  onRunScheduledAdjustments,
}: SalaryAdjustmentPanelProps) {
  const toast = useToast();
  const activeEmployees = useMemo(
    () => employees.filter((e) => !e.isDeleted && e.status === "Active"),
    [employees]
  );

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("All");
  const [syncFilter, setSyncFilter] = useState<string>("All");

  // Create/Edit Modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingAdj, setEditingAdj] = useState<SalaryAdjustmentRequest | null>(null);
  const [selectedEmpId, setSelectedEmpId] = useState("");
  const [adjType, setAdjType] = useState<SalaryAdjustmentType>("Annual Increment");
  const [proposedSalaryInput, setProposedSalaryInput] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(todayIsoDate());
  const [reason, setReason] = useState("");
  const [supportingDocs, setSupportingDocs] = useState<SalaryAdjustmentDocument[]>([]);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [savingForm, setSavingForm] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  // Review / Detail Modal state
  const [reviewAdj, setReviewAdj] = useState<SalaryAdjustmentRequest | null>(null);
  const [reviewComments, setReviewComments] = useState("");
  const [processingDecision, setProcessingDecision] = useState(false);
  const [runningScheduled, setRunningScheduled] = useState(false);

  const canInitiate = canUserInitiateSalaryAdjustment(currentUser, canCreate || canEdit);

  useEffect(() => {
    if (preselectedEmployeeId && canInitiate) {
      openCreateModal(preselectedEmployeeId);
      onClearPreselectedEmployee?.();
    }
  }, [preselectedEmployeeId]);

  const getCurrentSalaryForEmployee = (empId: string): number => {
    const struct = salaryStructures.find((s) => s.employeeId === empId);
    return struct ? Number(struct.basicSalary || 0) : 0;
  };

  const openCreateModal = (employeeId?: string) => {
    setEditingAdj(null);
    setSelectedEmpId(employeeId || activeEmployees[0]?.employeeId || "");
    setAdjType("Annual Increment");
    setProposedSalaryInput("");
    setEffectiveDate(todayIsoDate());
    setReason("");
    setSupportingDocs([]);
    setFormErrors({});
    setFormOpen(true);
  };

  const openEditModal = (adj: SalaryAdjustmentRequest) => {
    setEditingAdj(adj);
    setSelectedEmpId(adj.employeeId);
    setAdjType(adj.adjustmentType);
    setProposedSalaryInput(String(adj.proposedBasicSalary));
    setEffectiveDate(adj.effectiveDate);
    setReason(adj.reason);
    setSupportingDocs(adj.supportingDocuments || []);
    setFormErrors({});
    setFormOpen(true);
  };

  const selectedEmployee = useMemo(
    () => activeEmployees.find((e) => e.employeeId === selectedEmpId) || employees.find((e) => e.employeeId === selectedEmpId),
    [activeEmployees, employees, selectedEmpId]
  );

  const liveCurrentSalary = useMemo(
    () => (selectedEmpId ? getCurrentSalaryForEmployee(selectedEmpId) : 0),
    [selectedEmpId, salaryStructures]
  );

  const liveDelta = useMemo(() => {
    const proposed = Number(proposedSalaryInput);
    if (!Number.isFinite(proposed) || proposedSalaryInput === "") {
      return { salaryDifference: 0, percentageChange: null as number | null };
    }
    return computeSalaryAdjustmentDelta(liveCurrentSalary, proposed);
  }, [liveCurrentSalary, proposedSalaryInput]);

  const sortedAdjustments = useMemo(
    () =>
      [...salaryAdjustments].sort((a, b) =>
        (b.updatedDate || b.requestedDate || "").localeCompare(a.updatedDate || a.requestedDate || "")
      ),
    [salaryAdjustments]
  );

  const filteredAdjustments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sortedAdjustments.filter((a) => {
      const matchQuery =
        !q ||
        a.employeeName.toLowerCase().includes(q) ||
        a.employeeId.toLowerCase().includes(q) ||
        a.requestRefNo.toLowerCase().includes(q) ||
        a.adjustmentType.toLowerCase().includes(q);
      const matchStatus = statusFilter === "All" || a.status === statusFilter;
      const matchSync = syncFilter === "All" || a.applicationStatus === syncFilter;
      return matchQuery && matchStatus && matchSync;
    });
  }, [sortedAdjustments, searchTerm, statusFilter, syncFilter]);

  const counts = useMemo(() => {
    const pending = salaryAdjustments.filter(
      (a) => a.status === "Submitted" || a.status === "Pending Approval"
    ).length;
    const applied = salaryAdjustments.filter(
      (a) => a.status === "Approved" && a.applicationStatus === "Applied"
    ).length;
    const scheduled = salaryAdjustments.filter(
      (a) => a.status === "Approved" && a.applicationStatus === "Scheduled"
    ).length;
    const dueScheduled = salaryAdjustments.filter(
      (a) =>
        a.status === "Approved" &&
        a.applicationStatus === "Scheduled" &&
        isSalaryAdjustmentDue(a.effectiveDate)
    ).length;
    const failed = salaryAdjustments.filter(
      (a) => a.status === "Approved" && a.applicationStatus === "Failed"
    ).length;
    return { pending, applied, scheduled, dueScheduled, failed };
  }, [salaryAdjustments]);

  const handleUploadSupportingDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !selectedEmpId) return;
    const check = validateDocumentUpload(file);
    if (!check.valid) {
      toast.showError(check.error || "Invalid supporting document file.");
      return;
    }
    setUploadingDoc(true);
    try {
      const uploaded = await uploadFileToStorage(`salary_adjustments/${sanitizeEmployeeDocId(selectedEmpId)}`, file);
      const docMeta: SalaryAdjustmentDocument = {
        id: `SADOC_${Date.now()}`,
        fileName: uploaded.name,
        fileUrl: uploaded.url,
        storagePath: uploaded.fullPath,
        uploadedBy: currentUser?.email || "HR",
        uploadedDate: todayIsoDate(),
      };
      setSupportingDocs((prev) => [...prev, docMeta]);
      toast.showSuccess(`Uploaded supporting document "${uploaded.name}".`);
    } catch (err: any) {
      toast.showError(err?.message || "Failed to upload supporting document.");
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleSave = async (submitForApproval: boolean) => {
    if (savingForm) return;
    const check = validateSalaryAdjustmentForm({
      employeeId: selectedEmpId,
      adjustmentType: adjType,
      currentBasicSalary: liveCurrentSalary,
      proposedBasicSalary: proposedSalaryInput,
      effectiveDate,
      reason,
    });
    if (!check.valid || !selectedEmployee) {
      setFormErrors(check.errors);
      focusFirstInvalidField(check.errors);
      return;
    }

    setFormErrors({});
    setSavingForm(true);
    try {
      const deptName =
        departments.find((d) => d.id === selectedEmployee.departmentId)?.name ||
        selectedEmployee.departmentId ||
        "General";
      const res = await onSaveAdjustment({
        existingRequest: editingAdj,
        employee: selectedEmployee,
        departmentName: deptName,
        currentBasicSalary: liveCurrentSalary,
        proposedBasicSalary: Number(proposedSalaryInput),
        adjustmentType: adjType,
        effectiveDate,
        reason,
        submitForApproval,
        supportingDocuments: supportingDocs,
      });
      if (res.ok) {
        toast.showSuccess(
          submitForApproval
            ? `Salary adjustment submitted for approval for ${selectedEmployee.fullName}. Official salary remains unchanged until final approval.`
            : `Salary adjustment draft saved for ${selectedEmployee.fullName}.`
        );
        setFormOpen(false);
      } else {
        toast.showError(res.error || "Unable to save salary adjustment request.");
      }
    } finally {
      setSavingForm(false);
    }
  };

  const handleDecision = async (decision: "Approved" | "Rejected" | "Cancelled") => {
    if (!reviewAdj || processingDecision) return;
    if (decision === "Rejected" && !reviewComments.trim()) {
      toast.showError("Please enter a rejection reason before rejecting.");
      return;
    }
    setProcessingDecision(true);
    try {
      const res = await onReviewAdjustment({
        adjustment: reviewAdj,
        decision,
        comments: reviewComments,
      });
      if (res.ok) {
        if (res.alreadyProcessed) {
          toast.showInfo("This salary adjustment has already been approved and applied.");
        } else if (decision === "Approved") {
          const isScheduled = res.adjustment?.applicationStatus === "Scheduled";
          toast.showSuccess(
            isScheduled
              ? `Approved & scheduled for effective date ${reviewAdj.effectiveDate}.`
              : `Final approval completed. ${reviewAdj.employeeName}'s official salary has been updated and Payslip notification sent.`
          );
        } else {
          toast.showSuccess(`Salary adjustment ${decision.toLowerCase()}. Official salary unchanged.`);
        }
        setReviewAdj(null);
        setReviewComments("");
      } else {
        if (res.adjustment) {
          setReviewAdj(res.adjustment);
        }
        toast.showError(res.error || "Failed to process salary adjustment decision.");
      }
    } finally {
      setProcessingDecision(false);
    }
  };

  const statusBadgeClass = (status: string) => {
    switch (status) {
      case "Approved":
        return "bg-emerald-100 text-emerald-800";
      case "Pending Approval":
      case "Submitted":
        return "bg-amber-100 text-amber-800";
      case "Rejected":
        return "bg-rose-100 text-rose-800";
      case "Cancelled":
        return "bg-slate-200 text-slate-600";
      default:
        return "bg-slate-100 text-slate-700";
    }
  };

  const syncBadgeClass = (appStatus: string) => {
    switch (appStatus) {
      case "Applied":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "Scheduled":
        return "bg-sky-50 text-sky-700 border-sky-200";
      case "Failed":
        return "bg-rose-50 text-rose-700 border-rose-200";
      default:
        return "bg-slate-50 text-slate-500 border-slate-200";
    }
  };

  const approvalCheck = reviewAdj
    ? canUserApproveSalaryAdjustment(currentUser, canApprove, reviewAdj)
    : { allowed: false, reason: "" };

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-amber-200 rounded-xl p-4 shadow-2xs">
          <span className="text-[10px] font-bold uppercase text-amber-700">Pending Approval</span>
          <p className="text-2xl font-black text-slate-900 mt-1">{counts.pending}</p>
          <p className="text-[10px] text-slate-500">Awaiting authorized sign-off</p>
        </div>
        <div className="bg-white border border-emerald-200 rounded-xl p-4 shadow-2xs">
          <span className="text-[10px] font-bold uppercase text-emerald-700">Approved &amp; Applied</span>
          <p className="text-2xl font-black text-emerald-800 mt-1">{counts.applied}</p>
          <p className="text-[10px] text-slate-500">Official salary synced to Payslip</p>
        </div>
        <div className="bg-white border border-sky-200 rounded-xl p-4 shadow-2xs">
          <span className="text-[10px] font-bold uppercase text-sky-700">Scheduled Future Effective</span>
          <p className="text-2xl font-black text-sky-800 mt-1">{counts.scheduled}</p>
          <p className="text-[10px] text-slate-500">
            {counts.dueScheduled > 0
              ? `${counts.dueScheduled} due for application today`
              : "Applies automatically on effective date"}
          </p>
        </div>
        <div className="bg-white border border-rose-200 rounded-xl p-4 shadow-2xs">
          <span className="text-[10px] font-bold uppercase text-rose-700">Failed Sync</span>
          <p className="text-2xl font-black text-rose-800 mt-1">{counts.failed}</p>
          <p className="text-[10px] text-slate-500">Retry safely without duplication</p>
        </div>
      </div>

      {/* Filters & Actions */}
      <div className="bg-white border rounded-xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row gap-2 flex-1">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search Employee ID, Name, Ref No, or Type..."
              className="w-full pl-9 pr-3 py-1.5 border rounded-lg text-xs"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold"
          >
            <option value="All">All Request Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Pending Approval">Pending Approval</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Rejected</option>
            <option value="Cancelled">Cancelled</option>
          </select>
          <select
            value={syncFilter}
            onChange={(e) => setSyncFilter(e.target.value)}
            className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold"
          >
            <option value="All">All Sync Statuses</option>
            <option value="Not Applicable">Not Applicable</option>
            <option value="Scheduled">Scheduled</option>
            <option value="Applied">Applied</option>
            <option value="Failed">Failed</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {counts.dueScheduled > 0 && canApprove && (
            <button
              type="button"
              disabled={runningScheduled}
              onClick={async () => {
                setRunningScheduled(true);
                try {
                  const res = await onRunScheduledAdjustments();
                  toast.showSuccess(
                    `Processed due adjustments: ${res.appliedCount} applied, ${res.failedCount} failed.`
                  );
                } finally {
                  setRunningScheduled(false);
                }
              }}
              className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runningScheduled ? "animate-spin" : ""}`} />
              <span>Apply Due Scheduled ({counts.dueScheduled})</span>
            </button>
          )}

          {canInitiate && (
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="px-3.5 py-1.5 bg-primary-custom hover:opacity-95 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 shadow-2xs"
            >
              <Plus className="h-3.5 w-3.5 text-accent-custom" />
              <span>New Salary Adjustment</span>
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border rounded-xl overflow-hidden shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                <th className="px-4 py-3">Ref &amp; Employee</th>
                <th className="px-4 py-3">Category &amp; Effective</th>
                <th className="px-4 py-3 text-right">Current Salary</th>
                <th className="px-4 py-3 text-right">Proposed Salary</th>
                <th className="px-4 py-3 text-right">Difference / %</th>
                <th className="px-4 py-3 text-center">Approval Status</th>
                <th className="px-4 py-3 text-center">Salary Sync</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredAdjustments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    No salary adjustment requests found matching the selected filters.
                  </td>
                </tr>
              ) : (
                filteredAdjustments.map((adj) => (
                  <tr key={adj.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <span className="font-bold text-slate-900 block">{adj.employeeName}</span>
                      <span className="text-[10px] font-semibold text-primary-custom">
                        {adj.employeeId} • {adj.requestRefNo}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-slate-800 block">{adj.adjustmentType}</span>
                      <span className="text-[10px] text-slate-500">Effective: {adj.effectiveDate}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-600">
                      {adj.currentBasicSalary.toLocaleString()} ETB
                    </td>
                    <td className="px-4 py-3 text-right font-black text-slate-900">
                      {adj.proposedBasicSalary.toLocaleString()} ETB
                    </td>
                    <td className="px-4 py-3 text-right font-bold">
                      <span className={adj.salaryDifference >= 0 ? "text-emerald-700" : "text-rose-700"}>
                        {adj.salaryDifference >= 0 ? "+" : ""}
                        {adj.salaryDifference.toLocaleString()} ETB
                      </span>
                      <span className="block text-[10px] text-slate-500">
                        {adj.percentageChange !== null
                          ? `${adj.percentageChange >= 0 ? "+" : ""}${adj.percentageChange}%`
                          : "N/A"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeClass(adj.status)}`}>
                        {adj.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${syncBadgeClass(adj.applicationStatus)}`}>
                        {adj.applicationStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => {
                          setReviewAdj(adj);
                          setReviewComments("");
                        }}
                        className="px-2.5 py-1 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg inline-flex items-center gap-1"
                      >
                        <Eye className="h-3 w-3" />
                        <span>
                          {adj.status === "Pending Approval" || adj.status === "Submitted" ? "Review" : "View"}
                        </span>
                      </button>

                      {adj.status === "Draft" && canInitiate && (
                        <button
                          type="button"
                          onClick={() => openEditModal(adj)}
                          className="px-2.5 py-1 text-[11px] font-bold bg-primary-custom text-white rounded-lg inline-flex items-center gap-1"
                        >
                          <Edit className="h-3 w-3" /> Edit
                        </button>
                      )}

                      {adj.status === "Approved" && adj.applicationStatus === "Failed" && canApprove && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await onRetryAdjustment(adj);
                            if (res.ok) {
                              toast.showSuccess(`Retry succeeded: ${adj.employeeName}'s salary record updated.`);
                            } else {
                              toast.showError(res.error || "Retry failed.");
                            }
                          }}
                          className="px-2.5 py-1 text-[11px] font-bold bg-rose-600 text-white rounded-lg inline-flex items-center gap-1"
                        >
                          <RefreshCw className="h-3 w-3" /> Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {formOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-xl max-w-xl w-full overflow-hidden my-6 animate-in fade-in zoom-in-95">
            <div className="bg-primary-custom text-white px-5 py-3.5 flex justify-between items-center">
              <div>
                <h3 className="text-xs font-bold uppercase">
                  {editingAdj ? `Edit Salary Adjustment Draft (${editingAdj.requestRefNo})` : "Initiate Salary Adjustment Request"}
                </h3>
                <p className="text-[10px] text-accent-custom">
                  Official salary updates automatically only after final approval.
                </p>
              </div>
              <button type="button" onClick={() => setFormOpen(false)} className="text-white/80 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[82vh] overflow-y-auto">
              <ValidationSummary errors={formErrors} />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-bold text-slate-700">Employee *</label>
                  <select
                    data-field="adjEmployeeId"
                    disabled={Boolean(editingAdj)}
                    value={selectedEmpId}
                    onChange={(e) => {
                      setSelectedEmpId(e.target.value);
                      if (formErrors.adjEmployeeId) setFormErrors((p) => ({ ...p, adjEmployeeId: "" }));
                    }}
                    className={fieldInputClass(Boolean(formErrors.adjEmployeeId), "w-full px-3 py-2 border rounded-lg bg-white")}
                  >
                    <option value="">Select Employee...</option>
                    {activeEmployees.map((emp) => (
                      <option key={emp.employeeId} value={emp.employeeId}>
                        {emp.fullName} ({emp.employeeId})
                      </option>
                    ))}
                  </select>
                  <FormFieldError error={formErrors.adjEmployeeId} />
                </div>

                <div className="space-y-1">
                  <label className="block font-bold text-slate-700">Adjustment Category *</label>
                  <select
                    data-field="adjType"
                    value={adjType}
                    onChange={(e) => setAdjType(e.target.value as SalaryAdjustmentType)}
                    className={fieldInputClass(Boolean(formErrors.adjType), "w-full px-3 py-2 border rounded-lg bg-white")}
                  >
                    {VALID_SALARY_ADJUSTMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <FormFieldError error={formErrors.adjType} />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-bold text-slate-700">Current Official Basic Salary</label>
                  <div className="px-3 py-2 border rounded-lg bg-slate-50 font-black text-slate-800">
                    {liveCurrentSalary.toLocaleString()} ETB
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block font-bold text-slate-700">Proposed New Basic Salary (ETB) *</label>
                  <input
                    data-field="adjProposedSalary"
                    type="number"
                    step="0.01"
                    min="0"
                    value={proposedSalaryInput}
                    onChange={(e) => {
                      setProposedSalaryInput(e.target.value);
                      if (formErrors.adjProposedSalary) setFormErrors((p) => ({ ...p, adjProposedSalary: "" }));
                    }}
                    placeholder="Enter proposed new basic salary"
                    className={fieldInputClass(Boolean(formErrors.adjProposedSalary), "w-full px-3 py-2 border rounded-lg font-bold")}
                  />
                  <FormFieldError error={formErrors.adjProposedSalary} />
                </div>
              </div>

              {/* Delta Preview */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">Calculated Adjustment Delta</span>
                  <p className="font-extrabold text-slate-800 mt-0.5 flex items-center gap-2">
                    <span>{liveCurrentSalary.toLocaleString()} ETB</span>
                    <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                    <span className="text-primary-custom">
                      {Number(proposedSalaryInput || 0).toLocaleString()} ETB
                    </span>
                  </p>
                </div>
                <div className="text-right">
                  <span
                    className={`font-black text-sm ${
                      liveDelta.salaryDifference >= 0 ? "text-emerald-700" : "text-rose-700"
                    }`}
                  >
                    {liveDelta.salaryDifference >= 0 ? "+" : ""}
                    {liveDelta.salaryDifference.toLocaleString()} ETB
                  </span>
                  <span className="block text-[10px] font-bold text-slate-500">
                    {liveDelta.percentageChange !== null
                      ? `${liveDelta.percentageChange >= 0 ? "+" : ""}${liveDelta.percentageChange}% change`
                      : "N/A %"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-bold text-slate-700">Effective Date *</label>
                  <input
                    data-field="adjEffectiveDate"
                    type="date"
                    value={effectiveDate}
                    onChange={(e) => {
                      setEffectiveDate(e.target.value);
                      if (formErrors.adjEffectiveDate) setFormErrors((p) => ({ ...p, adjEffectiveDate: "" }));
                    }}
                    className={fieldInputClass(Boolean(formErrors.adjEffectiveDate), "w-full px-3 py-2 border rounded-lg")}
                  />
                  <FormFieldError error={formErrors.adjEffectiveDate} />
                  {effectiveDate > todayIsoDate() && (
                    <p className="text-[10px] text-sky-700 font-semibold">
                      Future effective date: will enter Scheduled status after final approval and apply automatically on {effectiveDate}.
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="block font-bold text-slate-700">Supporting Documents (Optional)</label>
                  <label className="px-3 py-2 border border-dashed border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 flex items-center justify-center gap-2 cursor-pointer font-semibold text-slate-700">
                    <Upload className="h-3.5 w-3.5 text-primary-custom" />
                    <span>{uploadingDoc ? "Uploading..." : "Attach Approval Memo / Letter"}</span>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                      disabled={uploadingDoc || !selectedEmpId}
                      onChange={handleUploadSupportingDoc}
                      className="hidden"
                    />
                  </label>
                  {supportingDocs.length > 0 && (
                    <div className="space-y-1 pt-1">
                      {supportingDocs.map((d) => (
                        <div key={d.id} className="flex items-center justify-between text-[11px] bg-slate-50 px-2 py-1 rounded border">
                          <span className="truncate font-medium">{d.fileName}</span>
                          <button
                            type="button"
                            onClick={() => setSupportingDocs((p) => p.filter((x) => x.id !== d.id))}
                            className="text-rose-600 font-bold ml-2"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <label className="block font-bold text-slate-700">Justification / Reason *</label>
                <textarea
                  data-field="adjReason"
                  rows={3}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (formErrors.adjReason) setFormErrors((p) => ({ ...p, adjReason: "" }));
                  }}
                  placeholder="Specify board/committee decision, annual review rating, promotion letter ref, or correction details..."
                  className={fieldInputClass(Boolean(formErrors.adjReason), "w-full px-3 py-2 border rounded-lg")}
                />
                <FormFieldError error={formErrors.adjReason} />
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-3.5 py-2 border rounded-lg font-bold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingForm || uploadingDoc}
                  onClick={() => handleSave(false)}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg disabled:opacity-50"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={savingForm || uploadingDoc}
                  onClick={() => handleSave(true)}
                  className="px-4 py-2 bg-primary-custom hover:opacity-95 text-white font-bold rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5 text-accent-custom" />
                  <span>{savingForm ? "Submitting..." : "Submit for Approval"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Review & Approval Modal */}
      {reviewAdj && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full overflow-hidden my-6 animate-in fade-in zoom-in-95">
            <div className="bg-primary-custom text-white px-5 py-3.5 flex justify-between items-center">
              <div>
                <h3 className="text-xs font-bold uppercase">
                  Salary Adjustment Review — {reviewAdj.requestRefNo}
                </h3>
                <p className="text-[10px] text-accent-custom">
                  {reviewAdj.employeeName} ({reviewAdj.employeeId}) • {reviewAdj.departmentName}
                </p>
              </div>
              <button type="button" onClick={() => setReviewAdj(null)} className="text-white/80 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[82vh] overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b">
                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeClass(reviewAdj.status)}`}>
                    {reviewAdj.status}
                  </span>
                  <span className={`px-2.5 py-0.5 rounded border text-[10px] font-bold ${syncBadgeClass(reviewAdj.applicationStatus)}`}>
                    Salary Sync: {reviewAdj.applicationStatus}
                  </span>
                </div>
                <span className="text-[11px] text-slate-500">
                  Requested by <strong>{reviewAdj.requestedByName}</strong> on {reviewAdj.requestedDate}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border rounded-xl p-4">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">Current Basic</span>
                  <p className="font-bold text-slate-700 mt-0.5">{reviewAdj.currentBasicSalary.toLocaleString()} ETB</p>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">Proposed New Basic</span>
                  <p className="font-black text-slate-900 mt-0.5">{reviewAdj.proposedBasicSalary.toLocaleString()} ETB</p>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">Difference / %</span>
                  <p className={`font-black mt-0.5 ${reviewAdj.salaryDifference >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                    {reviewAdj.salaryDifference >= 0 ? "+" : ""}
                    {reviewAdj.salaryDifference.toLocaleString()} ETB (
                    {reviewAdj.percentageChange !== null
                      ? `${reviewAdj.percentageChange >= 0 ? "+" : ""}${reviewAdj.percentageChange}%`
                      : "N/A"}
                    )
                  </p>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">Effective Date</span>
                  <p className="font-bold text-primary-custom mt-0.5">{reviewAdj.effectiveDate}</p>
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-bold uppercase text-slate-400">Adjustment Category &amp; Justification</span>
                <p className="font-bold text-slate-800">{reviewAdj.adjustmentType}</p>
                <p className="text-slate-600 bg-slate-50 p-3 rounded-lg border">{reviewAdj.reason}</p>
              </div>

              {reviewAdj.supportingDocuments && reviewAdj.supportingDocuments.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Supporting Documents</span>
                  <div className="flex flex-wrap gap-2">
                    {reviewAdj.supportingDocuments.map((d) => (
                      <a
                        key={d.id}
                        href={d.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg font-semibold text-primary-custom flex items-center gap-1.5"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>{d.fileName}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {reviewAdj.processingError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Official Salary Sync Error</p>
                    <p className="text-[11px] mt-0.5">{reviewAdj.processingError}</p>
                  </div>
                </div>
              )}

              {reviewAdj.approvalHistory && reviewAdj.approvalHistory.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Workflow Audit History</span>
                  <div className="border rounded-lg divide-y max-h-40 overflow-y-auto">
                    {reviewAdj.approvalHistory.map((step, i) => (
                      <div key={i} className="p-2.5 text-[11px] flex items-start justify-between gap-2">
                        <div>
                          <span className="font-bold text-slate-800">{step.action}</span>
                          <span className="text-slate-500"> — {step.actorName || step.actor}</span>
                          {step.comments && <p className="text-slate-600 mt-0.5">{step.comments}</p>}
                        </div>
                        <span className="text-[10px] text-slate-400 shrink-0">{step.timestamp}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Decision Controls */}
              {(reviewAdj.status === "Pending Approval" || reviewAdj.status === "Submitted") && (
                <div className="border-t pt-4 space-y-3">
                  {!approvalCheck.allowed && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 flex items-start gap-2">
                      <Lock className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>{approvalCheck.reason}</span>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="block font-bold text-slate-700">
                      Approval Comments / Rejection Reason
                    </label>
                    <textarea
                      rows={2}
                      value={reviewComments}
                      onChange={(e) => setReviewComments(e.target.value)}
                      placeholder="Enter approval remarks (required if rejecting)..."
                      className="w-full px-3 py-2 border rounded-lg"
                    />
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    {canInitiate && (
                      <button
                        type="button"
                        disabled={processingDecision}
                        onClick={() => handleDecision("Cancelled")}
                        className="px-3.5 py-2 border border-slate-300 text-slate-700 font-bold rounded-lg hover:bg-slate-50 disabled:opacity-50"
                      >
                        Cancel Request
                      </button>
                    )}
                    {approvalCheck.allowed && (
                      <>
                        <button
                          type="button"
                          disabled={processingDecision}
                          onClick={() => handleDecision("Rejected")}
                          className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Reject</span>
                        </button>
                        <button
                          type="button"
                          disabled={processingDecision}
                          onClick={() => handleDecision("Approved")}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>
                            {processingDecision
                              ? "Processing..."
                              : isSalaryAdjustmentDue(reviewAdj.effectiveDate)
                              ? "Final Approve & Apply Official Salary"
                              : `Final Approve & Schedule (${reviewAdj.effectiveDate})`}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {reviewAdj.status === "Draft" && canInitiate && (
                <div className="border-t pt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={processingDecision}
                    onClick={() => handleDecision("Cancelled")}
                    className="px-3.5 py-2 border text-slate-700 font-bold rounded-lg hover:bg-slate-50"
                  >
                    Cancel Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = reviewAdj;
                      setReviewAdj(null);
                      openEditModal(target);
                    }}
                    className="px-4 py-2 bg-primary-custom text-white font-bold rounded-lg flex items-center gap-1.5"
                  >
                    <Edit className="h-3.5 w-3.5" />
                    <span>Edit / Submit Draft</span>
                  </button>
                </div>
              )}

              {reviewAdj.status === "Approved" && reviewAdj.applicationStatus === "Failed" && canApprove && (
                <div className="border-t pt-4 flex justify-end">
                  <button
                    type="button"
                    disabled={processingDecision}
                    onClick={async () => {
                      setProcessingDecision(true);
                      try {
                        const res = await onRetryAdjustment(reviewAdj);
                        if (res.ok) {
                          toast.showSuccess("Salary adjustment synced cleanly.");
                          setReviewAdj(null);
                        } else {
                          toast.showError(res.error || "Retry failed.");
                        }
                      } finally {
                        setProcessingDecision(false);
                      }
                    }}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg flex items-center gap-1.5"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Retry Apply Official Salary</span>
                  </button>
                </div>
              )}

              {reviewAdj.status === "Approved" && reviewAdj.applicationStatus === "Applied" && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>
                    Official salary updated on {reviewAdj.appliedDate || reviewAdj.updatedDate}. In-app notification linked to Payslip has been delivered.
                  </span>
                </div>
              )}

              {reviewAdj.status === "Approved" && reviewAdj.applicationStatus === "Scheduled" && (
                <div className="p-3 bg-sky-50 border border-sky-200 rounded-lg text-sky-900 flex items-center gap-2">
                  <Clock className="h-4 w-4 text-sky-600 shrink-0" />
                  <span>
                    Approved for future effective date ({reviewAdj.effectiveDate}). Official salary &amp; Payslip notification will execute automatically on that date.
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
