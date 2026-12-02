import React, { useState, useEffect, useMemo } from "react";
import {
  Employee, Department, CompanyConfig, User, ModulePermission,
  FamilyMember, MedicalExpense, MedicalPolicyConfig, RelationshipType,
  EmployeeBenefit, HRRequest, MedicalClaimStatus
} from "../types";
import {
  getDepartmentHeadManagedDeptIds,
  resolveOwnEmployeeRecord,
  getSubmenuActionPermission,
  UNAUTHORIZED_EMPLOYEE_RECORD_MSG,
  MISSING_EMPLOYEE_LINK_MSG,
  INSUFFICIENT_PERMISSION_MSG,
  FIRESTORE_SYNC_ERROR_MSG
} from "../utils/rbacUtils";
import { formatReportDateTime, ReportExportPayload } from "../utils/reportBranding";
import CompanyReportHeader from "./reports/CompanyReportHeader";
import ReportPrintButton from "./reports/ReportPrintButton";
import ReportPDFExportButton from "./reports/ReportPDFExportButton";
import { 
  Plus, Search, Edit, Trash2, Calendar, Check, X, Save, 
  FileSpreadsheet, RefreshCw, Calculator, Ban, Info, AlertTriangle,
  FileText, CheckCircle2, ShieldAlert, Clock, ArrowRight,
  Sliders, Settings, ChevronRight, Download, Filter, UserCheck, Layers, Award,
  HeartPulse, UserPlus, Users, DollarSign, ExternalLink, ShieldCheck, Stethoscope, Building2, Upload,
  Lock, Send, AlertCircle
} from "lucide-react";
import { uploadFileToStorage } from "../firebase";
import {
  validateMedicalClaimForm,
  validateMedicalFamilyForm,
  validateMedicalPolicyForm,
  validateDocumentUpload,
  focusFirstInvalidField,
  sanitizeEmployeeDocId
} from "../utils/validation";
import { FormFieldError, ValidationSummary, fieldInputClass } from "./ui/FormFeedback";
import { useToast, ConfirmDialog } from "./ui/ToastProvider";

interface MedicalManagementProps {
  medicalExpenses: MedicalExpense[];
  familyMembers: FamilyMember[];
  employeeBenefits?: EmployeeBenefit[];
  hrRequests?: HRRequest[];
  employees: Employee[];
  departments: Department[];
  companyConfig: CompanyConfig;
  currentUser: User | null;
  initialSubTab?: string;
  requestedEmployeeId?: string | null;
  syncError?: string | null;
  onRetrySync?: () => Promise<boolean> | boolean;
  onSubTabChange?: (subTab: string) => void;
  permissions?: ModulePermission;
  onAddMedicalExpense: (record: MedicalExpense) => Promise<boolean> | boolean;
  onUpdateMedicalExpense: (record: MedicalExpense) => Promise<boolean> | boolean | void;
  onDeleteMedicalExpense: (id: string) => Promise<boolean> | boolean | void;
  onAddFamilyMember: (record: FamilyMember) => Promise<boolean> | boolean;
  onUpdateFamilyMember: (record: FamilyMember) => Promise<boolean> | boolean | void;
  onDeleteFamilyMember?: (id: string) => Promise<boolean> | boolean;
  onSubmitHRRequest?: (req: HRRequest) => Promise<boolean> | boolean;
  onUpdateConfig: (config: CompanyConfig) => void;
  onLogAction: (module: string, action: string, record: string, details: string) => void;
}

export default function MedicalManagement({
  medicalExpenses,
  familyMembers,
  employeeBenefits = [],
  hrRequests = [],
  employees,
  departments,
  companyConfig,
  currentUser,
  initialSubTab = "dashboard",
  requestedEmployeeId,
  syncError,
  onRetrySync,
  onSubTabChange,
  permissions,
  onAddMedicalExpense,
  onUpdateMedicalExpense,
  onDeleteMedicalExpense,
  onAddFamilyMember,
  onUpdateFamilyMember,
  onDeleteFamilyMember,
  onSubmitHRRequest,
  onUpdateConfig,
  onLogAction
}: MedicalManagementProps) {
  const isEmployee = currentUser?.role === "Employee";
  const myEmployee = useMemo(
    () => resolveOwnEmployeeRecord(currentUser, employees),
    [currentUser, employees]
  );
  const hasEmployeeLink = !isEmployee || Boolean(myEmployee);

  const canCreate =
    hasEmployeeLink &&
    (permissions ? (permissions.enabled && permissions.actions.create) : currentUser?.role !== "Auditor");
  const canEdit =
    hasEmployeeLink &&
    (permissions ? (permissions.enabled && permissions.actions.edit) : currentUser?.role !== "Auditor");
  const canDelete =
    !isEmployee &&
    (permissions
      ? (permissions.enabled && permissions.actions.delete)
      : (currentUser?.role === "Administrator" || currentUser?.role === "HR Officer"));
  const canApprove =
    !isEmployee &&
    (permissions
      ? (permissions.enabled && permissions.actions.approve)
      : (currentUser?.role === "Administrator" || currentUser?.role === "HR Officer"));
  const canExport = !isEmployee && (permissions ? permissions.actions.export : true);
  const canPrint = !isEmployee && (permissions ? permissions.actions.print : canExport);

  const canCreateClaim =
    hasEmployeeLink &&
    (permissions ? getSubmenuActionPermission(permissions, "claims", "create", canCreate) : canCreate);
  const canEditClaim =
    hasEmployeeLink &&
    (permissions ? getSubmenuActionPermission(permissions, "claims", "edit", canEdit) : canEdit);
  const canCreateFamily =
    hasEmployeeLink &&
    (permissions ? getSubmenuActionPermission(permissions, "family", "create", canCreate) : canCreate);
  const canEditFamily =
    hasEmployeeLink &&
    (permissions ? getSubmenuActionPermission(permissions, "family", "edit", canEdit) : canEdit);

  const canViewSub = (subId: string) => {
    if (isEmployee && (subId === "policy" || subId === "reports")) {
      return false;
    }
    if (!permissions) {
      if (subId === "policy") return currentUser?.role === "Administrator" || currentUser?.role === "Auditor";
      return true;
    }
    return permissions.submenus[subId] !== false;
  };

  const isUnauthorizedTarget = Boolean(
    isEmployee && requestedEmployeeId && (!myEmployee || requestedEmployeeId !== myEmployee.employeeId)
  );

  const isDeptHead = currentUser?.role === "Department Head";
  const managedDeptIds = useMemo(
    () => (isDeptHead ? getDepartmentHeadManagedDeptIds(currentUser, departments, employees) : []),
    [isDeptHead, currentUser, departments, employees]
  );

  const allAllowedTabs = isEmployee
    ? ["dashboard", "claims", "family", "insurance_welfare", "reimbursement_request"]
    : ["dashboard", "claims", "family", "policy", "reports", "insurance_welfare"];

  // Navigation Subtab state
  const [activeSubTab, setActiveSubTab] = useState<string>(() => {
    if (initialSubTab && allAllowedTabs.includes(initialSubTab) && canViewSub(initialSubTab)) {
      return initialSubTab;
    }
    const firstAllowed = allAllowedTabs.find(canViewSub);
    return firstAllowed || "dashboard";
  });

  useEffect(() => {
    if (initialSubTab && allAllowedTabs.includes(initialSubTab) && canViewSub(initialSubTab)) {
      setActiveSubTab(initialSubTab);
    } else {
      const firstAllowed = allAllowedTabs.find(canViewSub);
      if (firstAllowed) setActiveSubTab(firstAllowed);
    }
  }, [initialSubTab, permissions, isEmployee]);

  const changeSubTab = (subTab: string) => {
    if (!canViewSub(subTab)) return;
    setActiveSubTab(subTab);
    if (onSubTabChange) {
      onSubTabChange(subTab);
    }
  };

  // ESS Medical Reimbursement Request Form State
  const [reimbBeneficiaryType, setReimbBeneficiaryType] = useState<"Employee" | "Family Member">("Employee");
  const [reimbFamilyId, setReimbFamilyId] = useState("");
  const [reimbService, setReimbService] = useState("");
  const [reimbFacility, setReimbFacility] = useState("");
  const [reimbDate, setReimbDate] = useState(new Date().toISOString().split("T")[0]);
  const [reimbInvoice, setReimbInvoice] = useState("");
  const [reimbAmount, setReimbAmount] = useState("");
  const [reimbNotes, setReimbNotes] = useState("");
  const [reimbReceiptUrl, setReimbReceiptUrl] = useState("");
  const [reimbUploading, setReimbUploading] = useState(false);
  const [reimbSubmitting, setReimbSubmitting] = useState(false);

  // Policy configuration with fallback
  const medicalPolicy: MedicalPolicyConfig = useMemo(() => {
    return companyConfig.medicalPolicyConfig || {
      defaultFamilyAllocationETB: 100000,
      employeeAllocationUnlimited: true,
      requiresInvoiceNumber: true,
      currencySymbol: "ETB"
    };
  }, [companyConfig]);

  const activeEmployees = useMemo(() => employees.filter(e => {
    if (e.status !== "Active" || e.isDeleted) return false;
    if (isEmployee) {
      return Boolean(myEmployee && e.employeeId === myEmployee.employeeId);
    }
    if (isDeptHead && managedDeptIds.length > 0) {
      return managedDeptIds.includes(e.departmentId);
    }
    return true;
  }), [employees, isEmployee, myEmployee, isDeptHead, managedDeptIds]);

  const isRecordInScope = (employeeId: string) => {
    if (isEmployee) {
      return Boolean(myEmployee && employeeId === myEmployee.employeeId);
    }
    if (isDeptHead && managedDeptIds.length > 0) {
      const emp = employees.find(e => e.employeeId === employeeId);
      return emp ? managedDeptIds.includes(emp.departmentId) : false;
    }
    return true;
  };

  const scopedMedicalExpenses = useMemo(
    () => medicalExpenses.filter(m => isRecordInScope(m.employeeId)),
    [medicalExpenses, isEmployee, myEmployee, isDeptHead, managedDeptIds]
  );

  // Calculate per-employee medical summary (Employee Expenses, Family Expenses, Remaining Allocation)
  const employeeMedicalSummaries = useMemo(() => {
    const defaultAllocation = medicalPolicy.defaultFamilyAllocationETB || 100000;
    return activeEmployees.map(emp => {
      if (isEmployee && (!myEmployee || emp.employeeId !== myEmployee.employeeId)) return null;
      const empExpenses = medicalExpenses
        .filter(m => m.employeeId === emp.employeeId && m.beneficiaryType === "Employee")
        .reduce((sum, m) => sum + (m.amountETB || 0), 0);

      const familyExpenses = medicalExpenses
        .filter(m => m.employeeId === emp.employeeId && m.beneficiaryType === "Family Member")
        .reduce((sum, m) => sum + (m.amountETB || 0), 0);

      const empFamilyMembers = familyMembers.filter(f => f.employeeId === emp.employeeId && f.status === "Active");

      const remainingAllocation = Math.max(0, defaultAllocation - familyExpenses);
      const isOverdrawn = familyExpenses > defaultAllocation;

      return {
        employeeId: emp.employeeId,
        fullName: emp.fullName,
        departmentId: emp.departmentId,
        empExpenses,
        familyExpenses,
        totalExpenses: empExpenses + familyExpenses,
        allocatedFamilyLimit: defaultAllocation,
        remainingAllocation,
        isOverdrawn,
        activeFamilyCount: empFamilyMembers.length
      };
    }).filter(Boolean) as any[];
  }, [activeEmployees, medicalExpenses, familyMembers, medicalPolicy, currentUser]);

  // Total organization-wide medical metrics
  const totalMetrics = useMemo(() => {
    const filteredExpenses = medicalExpenses.filter(m => isRecordInScope(m.employeeId));
    const filteredFamilyMembers = familyMembers.filter(f => isRecordInScope(f.employeeId));

    const totalEmpMedical = filteredExpenses
      .filter(m => m.beneficiaryType === "Employee")
      .reduce((sum, m) => sum + (m.amountETB || 0), 0);

    const totalFamilyMedical = filteredExpenses
      .filter(m => m.beneficiaryType === "Family Member")
      .reduce((sum, m) => sum + (m.amountETB || 0), 0);

    const totalCombined = totalEmpMedical + totalFamilyMedical;
    const totalFamilyAllocated = (isEmployee ? 1 : activeEmployees.length) * (medicalPolicy.defaultFamilyAllocationETB || 100000);
    const totalFamilyRemaining = Math.max(0, totalFamilyAllocated - totalFamilyMedical);

    return {
      totalEmpMedical,
      totalFamilyMedical,
      totalCombined,
      totalFamilyAllocated,
      totalFamilyRemaining,
      activeFamilyMembersCount: filteredFamilyMembers.filter(f => f.status === "Active").length
    };
  }, [medicalExpenses, familyMembers, activeEmployees, medicalPolicy, currentUser]);

  // ==========================================
  // CLAIMS REGISTER STATE & MODALS
  // ==========================================
  const [claimSearchTerm, setClaimSearchTerm] = useState("");
  const [claimBeneficiaryFilter, setClaimBeneficiaryFilter] = useState("");
  const [claimDeptFilter, setClaimDeptFilter] = useState("");

  const [claimModalOpen, setClaimModalOpen] = useState(false);
  const [selectedClaim, setSelectedClaim] = useState<MedicalExpense | null>(null);

  // Claim Form State
  const [claimEmpId, setClaimEmpId] = useState("");
  const [claimBenType, setClaimBenType] = useState<"Employee" | "Family Member">("Family Member");
  const [claimFamilyMemberId, setClaimFamilyMemberId] = useState("");
  const [claimService, setClaimService] = useState("");
  const [claimFacility, setClaimFacility] = useState("");
  const [claimDate, setClaimDate] = useState(new Date().toISOString().split("T")[0]);
  const [claimInvoiceNo, setClaimInvoiceNo] = useState("");
  const [claimAmount, setClaimAmount] = useState<number | "">("");
  const [claimDocUrl, setClaimDocUrl] = useState("");
  const [claimDocUploading, setClaimDocUploading] = useState(false);
  const [claimDocUploadStatus, setClaimDocUploadStatus] = useState("");
  const [claimRemarks, setClaimRemarks] = useState("");
  const [claimStatus, setClaimStatus] = useState<MedicalClaimStatus>("Pending");
  const [claimAdminBypass, setClaimAdminBypass] = useState(false);

  const toast = useToast();
  const [claimError, setClaimError] = useState("");
  const [claimSuccess, setClaimSuccess] = useState("");
  const [claimFieldErrors, setClaimFieldErrors] = useState<Record<string, string>>({});
  const [isSavingClaim, setIsSavingClaim] = useState(false);
  const [retryingSync, setRetryingSync] = useState(false);

  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: React.ReactNode;
    confirmText: string;
    variant: "danger" | "warning" | "primary";
    onConfirm: () => void;
  } | null>(null);

  const clearClaimFieldError = (key: string) => {
    setClaimFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleReceiptFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setClaimError("");
    setClaimDocUploadStatus("");
    const fileCheck = validateDocumentUpload(file, {
      maxSizeMB: 10,
      allowedExtensions: ["pdf", "png", "jpg", "jpeg", "webp"]
    });
    if (!fileCheck.valid) {
      const msg = fileCheck.error || "Invalid receipt file.";
      setClaimError(msg);
      toast.showError(msg, "File Validation Error");
      e.target.value = "";
      return;
    }
    if (isEmployee && !myEmployee) {
      setClaimError(MISSING_EMPLOYEE_LINK_MSG);
      toast.showError(MISSING_EMPLOYEE_LINK_MSG);
      e.target.value = "";
      return;
    }
    setClaimDocUploading(true);
    try {
      const targetEmp = sanitizeEmployeeDocId(
        isEmployee && myEmployee
          ? myEmployee.employeeId
          : (claimEmpId || currentUser?.employeeId || "general")
      );
      const uploaded = await uploadFileToStorage(`medical_receipts/${targetEmp}`, file);
      setClaimDocUrl(uploaded.url);
      setClaimDocUploadStatus(`Uploaded '${file.name}' to Firebase Storage.`);
      toast.showSuccess(`Receipt '${file.name}' uploaded successfully.`, "Upload Complete");
    } catch (err: any) {
      const msg = err?.message || "Failed to upload receipt file to Firebase Storage.";
      setClaimError(msg);
      toast.showError(msg, "Upload Failed");
    } finally {
      setClaimDocUploading(false);
      e.target.value = "";
    }
  };

  // Available family members for selected employee
  const availableFamilyMembers = useMemo(() => {
    if (!claimEmpId) return [];
    return familyMembers.filter(f => f.employeeId === claimEmpId && f.status === "Active" && f.medicalEligibility);
  }, [claimEmpId, familyMembers]);

  // Selected employee's remaining family allocation preview
  const selectedEmpFamilyAllocationState = useMemo(() => {
    if (!claimEmpId) return { allocated: 100000, currentUsed: 0, remaining: 100000 };
    const empSummary = employeeMedicalSummaries.find(s => s.employeeId === claimEmpId);
    if (empSummary) {
      // If editing existing claim, subtract existing claim amount from used to check available room
      let used = empSummary.familyExpenses;
      if (selectedClaim && selectedClaim.beneficiaryType === "Family Member" && selectedClaim.employeeId === claimEmpId) {
        used = Math.max(0, used - selectedClaim.amountETB);
      }
      return {
        allocated: empSummary.allocatedFamilyLimit,
        currentUsed: used,
        remaining: Math.max(0, empSummary.allocatedFamilyLimit - used)
      };
    }
    return { allocated: 100000, currentUsed: 0, remaining: 100000 };
  }, [claimEmpId, employeeMedicalSummaries, selectedClaim]);

  const resetClaimForm = () => {
    const firstEmp = isEmployee ? (myEmployee?.employeeId || "") : (activeEmployees[0]?.employeeId || "");
    setClaimEmpId(firstEmp);
    setClaimBenType("Family Member");
    const empFams = familyMembers.filter(f => f.employeeId === firstEmp && f.status === "Active");
    setClaimFamilyMemberId(empFams[0]?.id || "");
    setClaimService("");
    setClaimFacility("");
    setClaimDate(new Date().toISOString().split("T")[0]);
    setClaimInvoiceNo("");
    setClaimAmount("");
    setClaimDocUrl("");
    setClaimDocUploadStatus("");
    setClaimRemarks("");
    setClaimStatus("Pending");
    setClaimAdminBypass(false);
    setClaimError("");
    setClaimSuccess("");
    setClaimFieldErrors({});
  };

  const handleOpenClaimAdd = () => {
    if (!canCreateClaim) {
      toast.showError(hasEmployeeLink ? INSUFFICIENT_PERMISSION_MSG : MISSING_EMPLOYEE_LINK_MSG);
      return;
    }
    setSelectedClaim(null);
    resetClaimForm();
    setClaimModalOpen(true);
  };

  const handleOpenClaimEdit = (rec: MedicalExpense) => {
    if (!canEditClaim) {
      toast.showError(hasEmployeeLink ? INSUFFICIENT_PERMISSION_MSG : MISSING_EMPLOYEE_LINK_MSG);
      return;
    }
    if (isEmployee) {
      if (!myEmployee || rec.employeeId !== myEmployee.employeeId) {
        toast.showError(INSUFFICIENT_PERMISSION_MSG);
        return;
      }
      if ((rec.status || "Pending") !== "Pending") {
        toast.showError("Only Pending medical claims can be modified.");
        return;
      }
    }
    setSelectedClaim(rec);
    setClaimEmpId(rec.employeeId);
    setClaimBenType(rec.beneficiaryType);
    setClaimFamilyMemberId(rec.familyMemberId || "");
    setClaimService(rec.medicalService);
    setClaimFacility(rec.facilityName);
    setClaimDate(rec.expenseDate);
    setClaimInvoiceNo(rec.invoiceNumber);
    setClaimAmount(rec.amountETB);
    setClaimDocUrl(rec.supportingDocumentUrl || "");
    setClaimDocUploadStatus("");
    setClaimRemarks(rec.remarks || "");
    setClaimStatus(rec.status || "Pending");
    setClaimAdminBypass(false);
    setClaimError("");
    setClaimSuccess("");
    setClaimFieldErrors({});
    setClaimModalOpen(true);
  };

  const handleSaveClaimSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSavingClaim) return;
    setClaimError("");
    setClaimSuccess("");

    if (isEmployee && !myEmployee) {
      setClaimError(MISSING_EMPLOYEE_LINK_MSG);
      return;
    }
    const targetEmpId = isEmployee && myEmployee ? myEmployee.employeeId : claimEmpId;
    if (isEmployee && myEmployee && claimEmpId !== myEmployee.employeeId) {
      setClaimError(INSUFFICIENT_PERMISSION_MSG);
      return;
    }

    const existingInvoices = medicalExpenses
      .filter((m) => !selectedClaim || m.id !== selectedClaim.id)
      .map((m) => m.invoiceNumber)
      .filter(Boolean);

    const validation = validateMedicalClaimForm({
      employeeId: targetEmpId,
      beneficiaryType: claimBenType,
      familyMemberId: claimFamilyMemberId,
      medicalService: claimService,
      facilityName: claimFacility,
      expenseDate: claimDate,
      invoiceNumber: claimInvoiceNo,
      amountETB: claimAmount === "" ? "" : String(claimAmount),
      familyMembers,
      policy: medicalPolicy,
      remainingFamilyAllocation:
        claimBenType === "Family Member" && !claimAdminBypass
          ? selectedEmpFamilyAllocationState.remaining
          : undefined,
      existingInvoiceNumbers: existingInvoices,
      mode: selectedClaim ? "edit" : "add"
    });

    if (!validation.valid) {
      setClaimFieldErrors(validation.errors);
      setClaimError(validation.summaryMessage || "Please correct the highlighted fields.");
      focusFirstInvalidField(validation.errors, e.currentTarget);
      return;
    }

    const empObj = employees.find(e => e.employeeId === targetEmpId);
    if (!empObj) {
      const msg = isEmployee ? MISSING_EMPLOYEE_LINK_MSG : "Invalid Employee ID.";
      setClaimFieldErrors({ claimEmpId: msg });
      setClaimError(msg);
      focusFirstInvalidField({ claimEmpId: msg }, e.currentTarget);
      return;
    }

    let benName = empObj.fullName;
    let rel: "Self" | RelationshipType = "Self";

    if (claimBenType === "Family Member") {
      const famObj = familyMembers.find(f => f.id === claimFamilyMemberId && f.employeeId === targetEmpId);
      if (!famObj) {
        const msg = "Please select an eligible family member beneficiary.";
        setClaimFieldErrors({ claimFamilyMemberId: msg });
        setClaimError(msg);
        focusFirstInvalidField({ claimFamilyMemberId: msg }, e.currentTarget);
        return;
      }
      benName = famObj.fullName;
      rel = famObj.relationship;
    }

    setClaimFieldErrors({});
    setIsSavingClaim(true);

    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const effectiveStatus: MedicalClaimStatus = isEmployee
      ? "Pending"
      : (canApprove ? claimStatus : (selectedClaim?.status || "Pending"));

    const newClaim: MedicalExpense = {
      id: selectedClaim ? selectedClaim.id : `MED_${Date.now()}`,
      employeeId: targetEmpId,
      employeeEmail: empObj.email.trim().toLowerCase(),
      ownerUid: selectedClaim?.ownerUid || (isEmployee ? currentUser?.id : empObj.uid),
      employeeName: empObj.fullName,
      beneficiaryType: claimBenType,
      familyMemberId: claimBenType === "Family Member" ? claimFamilyMemberId : undefined,
      beneficiaryName: benName,
      relationship: rel,
      medicalService: claimService.trim(),
      facilityName: claimFacility.trim(),
      expenseDate: claimDate,
      invoiceNumber: claimInvoiceNo.trim(),
      amountETB: Number(claimAmount),
      supportingDocumentUrl: claimDocUrl.trim() || undefined,
      status: effectiveStatus,
      reviewedBy:
        !isEmployee && canApprove && effectiveStatus !== "Pending"
          ? (selectedClaim?.reviewedBy || currentUser?.email || "hr@ethiopianre.com")
          : selectedClaim?.reviewedBy,
      reviewedDate:
        !isEmployee && canApprove && effectiveStatus !== "Pending"
          ? (selectedClaim?.reviewedDate || nowStamp)
          : selectedClaim?.reviewedDate,
      remarks: claimRemarks.trim(),
      recordedBy: selectedClaim?.recordedBy || currentUser?.email || "system@ethiopianre.com",
      createdDate: selectedClaim ? selectedClaim.createdDate : nowStamp,
      updatedDate: nowStamp
    };

    if (selectedClaim) {
      const updateResult = await onUpdateMedicalExpense(newClaim);
      setIsSavingClaim(false);
      if (updateResult === false) {
        setClaimError(FIRESTORE_SYNC_ERROR_MSG);
        return;
      }
      setClaimSuccess("Medical expense claim updated successfully!");
      toast.showSuccess(`Updated medical claim #${newClaim.invoiceNumber} (${newClaim.amountETB.toLocaleString()} ETB).`, "Claim Updated");
      onLogAction("Medical", "Update Expense Claim", newClaim.id, `Updated claim for ${newClaim.beneficiaryName} (${newClaim.amountETB} ETB)`);
      setClaimModalOpen(false);
    } else {
      const ok = await onAddMedicalExpense(newClaim);
      setIsSavingClaim(false);
      if (ok) {
        setClaimSuccess("Medical expense claim recorded successfully!");
        toast.showSuccess(`Recorded claim #${newClaim.invoiceNumber} (${newClaim.amountETB.toLocaleString()} ETB).`, "Claim Recorded");
        onLogAction("Medical", "Create Expense Claim", newClaim.id, `Recorded medical claim of ${newClaim.amountETB} ETB for ${newClaim.beneficiaryName} at ${newClaim.facilityName}`);
        setClaimModalOpen(false);
      } else {
        setClaimError(FIRESTORE_SYNC_ERROR_MSG);
      }
    }
  };

  const handleDeleteClaim = (rec: MedicalExpense) => {
    setConfirmState({
      isOpen: true,
      title: "Delete Medical Expense Claim",
      message: (
        <span>
          Permanently delete medical expense claim <strong>#{rec.invoiceNumber || rec.id}</strong> for{" "}
          <strong>{rec.beneficiaryName}</strong> ({rec.amountETB.toLocaleString()} ETB)?
        </span>
      ),
      confirmText: "Delete Claim",
      variant: "danger",
      onConfirm: async () => {
        const ok = await onDeleteMedicalExpense(rec.id);
        if (ok !== false) {
          onLogAction("Medical", "Delete Expense Claim", rec.id, `Deleted claim #${rec.invoiceNumber} for ${rec.beneficiaryName}`);
          toast.showSuccess(`Deleted claim #${rec.invoiceNumber || rec.id}.`, "Claim Deleted");
        }
        setConfirmState(null);
      }
    });
  };

  // ==========================================
  // FAMILY MEMBER REGISTRY STATE & MODALS
  // ==========================================
  const [famSearchTerm, setFamSearchTerm] = useState("");
  const [famRelFilter, setFamRelFilter] = useState("");
  const [famStatusFilter, setFamStatusFilter] = useState("");

  const [famModalOpen, setFamModalOpen] = useState(false);
  const [selectedFam, setSelectedFam] = useState<FamilyMember | null>(null);

  // Family Form State
  const [famEmpId, setFamEmpId] = useState("");
  const [famFullName, setFamFullName] = useState("");
  const [famRelationship, setFamRelationship] = useState<RelationshipType>("Spouse");
  const [famGender, setFamGender] = useState<"Male" | "Female">("Female");
  const [famDob, setFamDob] = useState("1990-01-01");
  const [famPhone, setFamPhone] = useState("");
  const [famEligibility, setFamEligibility] = useState(true);
  const [famStatus, setFamStatus] = useState<"Active" | "Inactive">("Active");

  const [famError, setFamError] = useState("");
  const [famSuccess, setFamSuccess] = useState("");
  const [famFieldErrors, setFamFieldErrors] = useState<Record<string, string>>({});
  const [isSavingFam, setIsSavingFam] = useState(false);

  const clearFamFieldError = (key: string) => {
    setFamFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const resetFamForm = () => {
    setFamEmpId(isEmployee ? (myEmployee?.employeeId || "") : (activeEmployees[0]?.employeeId || ""));
    setFamFullName("");
    setFamRelationship("Spouse");
    setFamGender("Female");
    setFamDob("1992-01-01");
    setFamPhone("");
    setFamEligibility(true);
    setFamStatus("Active");
    setFamError("");
    setFamSuccess("");
    setFamFieldErrors({});
  };

  const handleOpenFamAdd = (empId?: string) => {
    if (!canCreateFamily) {
      toast.showError(hasEmployeeLink ? INSUFFICIENT_PERMISSION_MSG : MISSING_EMPLOYEE_LINK_MSG);
      return;
    }
    setSelectedFam(null);
    resetFamForm();
    if (empId && (!isEmployee || empId === myEmployee?.employeeId)) {
      setFamEmpId(empId);
    }
    setFamModalOpen(true);
  };

  const handleOpenFamEdit = (fam: FamilyMember) => {
    if (!canEditFamily) {
      toast.showError(hasEmployeeLink ? INSUFFICIENT_PERMISSION_MSG : MISSING_EMPLOYEE_LINK_MSG);
      return;
    }
    if (isEmployee && (!myEmployee || fam.employeeId !== myEmployee.employeeId)) {
      toast.showError(INSUFFICIENT_PERMISSION_MSG);
      return;
    }
    setSelectedFam(fam);
    setFamEmpId(fam.employeeId);
    setFamFullName(fam.fullName);
    setFamRelationship(fam.relationship);
    setFamGender(fam.gender);
    setFamDob(fam.dob);
    setFamPhone(fam.phoneNumber || "");
    setFamEligibility(fam.medicalEligibility);
    setFamStatus(fam.status);
    setFamError("");
    setFamSuccess("");
    setFamFieldErrors({});
    setFamModalOpen(true);
  };

  const handleSaveFamSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSavingFam) return;
    setFamError("");
    setFamSuccess("");

    if (isEmployee && !myEmployee) {
      setFamError(MISSING_EMPLOYEE_LINK_MSG);
      return;
    }
    const targetEmpId = isEmployee && myEmployee ? myEmployee.employeeId : famEmpId;
    if (isEmployee && myEmployee && famEmpId !== myEmployee.employeeId) {
      setFamError(INSUFFICIENT_PERMISSION_MSG);
      return;
    }

    const validation = validateMedicalFamilyForm({
      employeeId: targetEmpId,
      fullName: famFullName,
      relationship: famRelationship,
      gender: famGender,
      dob: famDob,
      phoneNumber: famPhone
    });

    if (!validation.valid) {
      setFamFieldErrors(validation.errors);
      setFamError(validation.summaryMessage || "Please correct the highlighted fields.");
      focusFirstInvalidField(validation.errors, e.currentTarget);
      return;
    }

    const empObj = employees.find(e => e.employeeId === targetEmpId);
    if (!empObj) {
      const msg = isEmployee ? MISSING_EMPLOYEE_LINK_MSG : "Invalid Employee ID.";
      setFamFieldErrors({ famEmpId: msg });
      setFamError(msg);
      focusFirstInvalidField({ famEmpId: msg }, e.currentTarget);
      return;
    }

    setFamFieldErrors({});
    setIsSavingFam(true);

    const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const newFam: FamilyMember = {
      id: selectedFam ? selectedFam.id : `FAM_${Date.now()}`,
      employeeId: targetEmpId,
      employeeEmail: empObj.email.trim().toLowerCase(),
      ownerUid: selectedFam?.ownerUid || (isEmployee ? currentUser?.id : empObj.uid),
      fullName: famFullName.trim(),
      relationship: famRelationship,
      gender: famGender,
      dob: famDob,
      phoneNumber: famPhone.trim() || undefined,
      medicalEligibility: famEligibility,
      status: famStatus,
      createdDate: selectedFam ? selectedFam.createdDate : nowStamp,
      updatedDate: nowStamp
    };

    if (selectedFam) {
      const updateResult = await onUpdateFamilyMember(newFam);
      setIsSavingFam(false);
      if (updateResult === false) {
        setFamError(FIRESTORE_SYNC_ERROR_MSG);
        return;
      }
      setFamSuccess("Family member record updated!");
      toast.showSuccess(`Updated family dependent ${newFam.fullName}.`, "Family Member Updated");
      onLogAction("Medical", "Update Family Member", newFam.id, `Updated family record of ${newFam.fullName} (${newFam.relationship}) for employee ${empObj.fullName}`);
      setFamModalOpen(false);
    } else {
      const ok = await onAddFamilyMember(newFam);
      setIsSavingFam(false);
      if (ok) {
        setFamSuccess("Family member registered successfully!");
        toast.showSuccess(`Registered ${newFam.fullName} (${newFam.relationship}) for ${empObj.fullName}.`, "Family Member Added");
        onLogAction("Medical", "Create Family Member", newFam.id, `Registered family member ${newFam.fullName} (${newFam.relationship}) for employee ${empObj.fullName}`);
        setFamModalOpen(false);
      } else {
        setFamError(FIRESTORE_SYNC_ERROR_MSG);
      }
    }
  };

  const handleToggleFamStatus = (fam: FamilyMember) => {
    const updatedStatus = fam.status === "Active" ? "Inactive" : "Active";
    setConfirmState({
      isOpen: true,
      title: `${updatedStatus === "Inactive" ? "Deactivate" : "Activate"} Family Member`,
      message: (
        <span>
          Change <strong>{fam.fullName}</strong>&apos;s medical benefit status to <strong>{updatedStatus}</strong>?
        </span>
      ),
      confirmText: `Set ${updatedStatus}`,
      variant: updatedStatus === "Inactive" ? "warning" : "primary",
      onConfirm: async () => {
        const updated = { ...fam, status: updatedStatus as any, updatedDate: new Date().toISOString().replace("T", " ").substring(0, 19) };
        const ok = await onUpdateFamilyMember(updated);
        if (ok !== false) {
          onLogAction("Medical", "Toggle Family Status", fam.id, `Set status of ${fam.fullName} to ${updatedStatus}`);
          toast.showInfo(`${fam.fullName} is now ${updatedStatus}.`, "Status Updated");
        }
        setConfirmState(null);
      }
    });
  };

  // ==========================================
  // POLICY CONFIGURATION STATE (Admin)
  // ==========================================
  const [polDefaultAlloc, setPolDefaultAlloc] = useState<number>(medicalPolicy.defaultFamilyAllocationETB);
  const [polReqInvoice, setPolReqInvoice] = useState<boolean>(medicalPolicy.requiresInvoiceNumber);
  const [polErrors, setPolErrors] = useState<Record<string, string>>({});

  const handleSavePolicySubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const validation = validateMedicalPolicyForm({
      defaultFamilyAllocationETB: Number(polDefaultAlloc),
      currencySymbol: medicalPolicy.currencySymbol || "ETB"
    });
    if (!validation.valid) {
      setPolErrors(validation.errors);
      focusFirstInvalidField(validation.errors, e.currentTarget);
      toast.showWarning(validation.summaryMessage || "Invalid policy configuration.", "Validation Error");
      return;
    }
    setPolErrors({});

    const updatedConfig: CompanyConfig = {
      ...companyConfig,
      medicalPolicyConfig: {
        ...medicalPolicy,
        defaultFamilyAllocationETB: Number(polDefaultAlloc),
        requiresInvoiceNumber: polReqInvoice,
        updatedBy: currentUser?.email || "contactesfaye@gmail.com",
        updatedDate: new Date().toISOString().replace("T", " ").substring(0, 19)
      }
    };

    onUpdateConfig(updatedConfig);
    onLogAction("MedicalPolicy", "Update Policy", "Family Allocation", `Updated default family aggregate allocation to ${Number(polDefaultAlloc).toLocaleString()} ETB per employee`);
    toast.showSuccess("Medical Benefit Policy updated successfully!", "Policy Saved");
  };

  // ==========================================
  // REPORTS STATE & EXPORT
  // ==========================================
  const [reportView, setReportView] = useState<"summary" | "beneficiary" | "department" | "claims">("summary");

  const handleExportCSV = () => {
    let csv = "data:text/csv;charset=utf-8,";
    if (reportView === "summary") {
      csv += "Employee ID,Employee Name,Department,Employee Medical Expenses (ETB),Family Medical Expenses (ETB),Total Expenses (ETB),Configured Family Allocation (ETB),Remaining Family Allocation (ETB)\r\n";
      employeeMedicalSummaries.forEach(s => {
        const dObj = departments.find(d => d.id === s.departmentId);
        csv += `"${s.employeeId}","${s.fullName}","${dObj?.name || ""}","${s.empExpenses}","${s.familyExpenses}","${s.totalExpenses}","${s.allocatedFamilyLimit}","${s.remainingAllocation}"\r\n`;
      });
    } else {
      csv += "Claim ID,Employee ID,Employee Name,Beneficiary Type,Beneficiary Name,Relationship,Service,Facility,Date,Invoice No,Amount ETB\r\n";
      scopedMedicalExpenses.forEach(m => {
        csv += `"${m.id}","${m.employeeId}","${m.employeeName}","${m.beneficiaryType}","${m.beneficiaryName}","${m.relationship}","${m.medicalService}","${m.facilityName}","${m.expenseDate}","${m.invoiceNumber}","${m.amountETB}"\r\n`;
      });
    }

    const encoded = encodeURI(csv);
    const link = document.createElement("a");
    link.setAttribute("href", encoded);
    link.setAttribute("download", `ethiore_medical_report_${reportView}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const buildMedicalReportPayload = (): ReportExportPayload => {
    const generatedAt = formatReportDateTime();
    if (reportView === "summary") {
      const totalEmp = employeeMedicalSummaries.reduce((s, x) => s + x.empExpenses, 0);
      const totalFam = employeeMedicalSummaries.reduce((s, x) => s + x.familyExpenses, 0);
      const totalAll = employeeMedicalSummaries.reduce((s, x) => s + x.totalExpenses, 0);
      const totalRem = employeeMedicalSummaries.reduce((s, x) => s + x.remainingAllocation, 0);
      return {
        reportTitle: "Medical Expense Allocation Summary Report",
        filePrefix: "Medical_Report",
        reportSubtitle: "Employee & Family Medical Benefit Utilization Summary (ETB)",
        generatedAt,
        generatedBy: currentUser?.fullName || currentUser?.email,
        orientation: "landscape",
        summaryMetrics: [
          { label: "Employees Covered", value: `${employeeMedicalSummaries.length}` },
          { label: "Employee Medical", value: `${totalEmp.toLocaleString()} ETB` },
          { label: "Family Medical", value: `${totalFam.toLocaleString()} ETB` },
          { label: "Total Medical Spend", value: `${totalAll.toLocaleString()} ETB` }
        ],
        columns: [
          { header: "Employee ID" },
          { header: "Employee Name" },
          { header: "Department" },
          { header: "Emp Medical (ETB)", align: "right" },
          { header: "Family Medical (ETB)", align: "right" },
          { header: "Total Expenses (ETB)", align: "right" },
          { header: "Family Cap (ETB)", align: "right" },
          { header: "Remaining Pool (ETB)", align: "right" }
        ],
        rows: employeeMedicalSummaries.map(s => {
          const dObj = departments.find(d => d.id === s.departmentId);
          return [
            s.employeeId,
            s.fullName,
            dObj?.name || "N/A",
            `${s.empExpenses.toLocaleString()} ETB`,
            `${s.familyExpenses.toLocaleString()} ETB`,
            `${s.totalExpenses.toLocaleString()} ETB`,
            `${s.allocatedFamilyLimit.toLocaleString()} ETB`,
            `${s.remainingAllocation.toLocaleString()} ETB`
          ];
        }),
        totalsRow: [
          "TOTAL",
          `${employeeMedicalSummaries.length} Employees`,
          "",
          `${totalEmp.toLocaleString()} ETB`,
          `${totalFam.toLocaleString()} ETB`,
          `${totalAll.toLocaleString()} ETB`,
          "",
          `${totalRem.toLocaleString()} ETB`
        ]
      };
    }

    const totalClaims = scopedMedicalExpenses.reduce((s, m) => s + m.amountETB, 0);
    return {
      reportTitle: "Medical Expense Claims Audit Log Report",
      filePrefix: "Medical_Claims_Report",
      reportSubtitle: "Itemized Medical Expense Claims Registry (ETB)",
      generatedAt,
      generatedBy: currentUser?.fullName || currentUser?.email,
      orientation: "landscape",
      summaryMetrics: [
        { label: "Total Claims", value: `${scopedMedicalExpenses.length}` },
        { label: "Total Claim Amount", value: `${totalClaims.toLocaleString()} ETB` }
      ],
      columns: [
        { header: "Claim ID" },
        { header: "Employee ID" },
        { header: "Beneficiary" },
        { header: "Medical Service" },
        { header: "Facility" },
        { header: "Invoice #" },
        { header: "Date" },
        { header: "Amount (ETB)", align: "right" }
      ],
      rows: scopedMedicalExpenses.map(m => [
        m.id,
        m.employeeId,
        `${m.beneficiaryName} (${m.relationship})`,
        m.medicalService,
        m.facilityName,
        m.invoiceNumber,
        m.expenseDate,
        `${m.amountETB.toLocaleString()} ETB`
      ]),
      totalsRow: [
        "TOTAL",
        `${scopedMedicalExpenses.length} Claims`,
        "",
        "",
        "",
        "",
        "",
        `${totalClaims.toLocaleString()} ETB`
      ]
    };
  };

  const { showSuccess: showToastSuccess, showError: showToastError } = useToast();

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
        <p className="text-xs text-amber-800">{MISSING_EMPLOYEE_LINK_MSG}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {syncError && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Firestore Sync Notice</p>
              <p className="text-[11px] mt-0.5">{FIRESTORE_SYNC_ERROR_MSG}</p>
            </div>
          </div>
          {onRetrySync && (
            <button
              type="button"
              disabled={retryingSync}
              onClick={async () => {
                setRetryingSync(true);
                try {
                  const ok = await onRetrySync();
                  if (ok) {
                    showToastSuccess("Records synchronized with Cloud Firestore.");
                  } else {
                    showToastError(FIRESTORE_SYNC_ERROR_MSG);
                  }
                } finally {
                  setRetryingSync(false);
                }
              }}
              className="px-3 py-1.5 bg-white border border-rose-300 text-rose-800 hover:bg-rose-100 rounded-lg font-bold text-[11px] flex items-center gap-1.5 shrink-0 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${retryingSync ? "animate-spin" : ""}`} />
              <span>{retryingSync ? "Retrying..." : "Retry Sync"}</span>
            </button>
          )}
        </div>
      )}
      {/* Top Banner Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-rose-50 rounded-lg border border-rose-200 text-rose-600">
              <HeartPulse className="h-5 w-5" />
            </span>
            <h1 className="text-lg font-bold text-slate-800 tracking-tight">Family Members &amp; Medical Expense Management</h1>
          </div>
          <p className="text-xs text-slate-500 font-medium mt-1">
            Ethiopian Reinsurance S.C. healthcare benefit administration, family dependent registry, and claim reimbursement tracker.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!canCreate && !canEdit && !canDelete && (
            <span
              title={!hasEmployeeLink ? MISSING_EMPLOYEE_LINK_MSG : INSUFFICIENT_PERMISSION_MSG}
              className="bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[10px] uppercase px-2.5 py-1 rounded-full flex items-center gap-1"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-amber-600" />
              <span>Read-Only Mode</span>
            </span>
          )}
          {canCreateFamily && (
            <button
              onClick={() => handleOpenFamAdd()}
              className="px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 shadow-2xs"
            >
              <UserPlus className="h-3.5 w-3.5 text-sky-600" />
              <span>Add Family Member</span>
            </button>
          )}
          {canCreateClaim && (
            <button
              onClick={() => handleOpenClaimAdd()}
              className="px-3.5 py-1.5 bg-primary-custom hover:opacity-95 text-white text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 shadow-2xs"
            >
              <Plus className="h-3.5 w-3.5 text-accent-custom" />
              <span>Record Expense Claim</span>
            </button>
          )}
        </div>
      </div>

      {/* ========================================== */}
      {/* SUBMENU 1: MEDICAL DASHBOARD */}
      {/* ========================================== */}
      {activeSubTab === "dashboard" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Employee Medical</p>
                <p className="text-xl font-extrabold text-slate-800 mt-1">
                  {totalMetrics.totalEmpMedical.toLocaleString()} <span className="text-xs font-semibold text-slate-500">ETB</span>
                </p>
                <span className="text-[9px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded mt-1 inline-block">
                  Unlimited Allocation Tier
                </span>
              </div>
              <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
                <Stethoscope className="h-5 w-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Family Medical</p>
                <p className="text-xl font-extrabold text-slate-800 mt-1">
                  {totalMetrics.totalFamilyMedical.toLocaleString()} <span className="text-xs font-semibold text-slate-500">ETB</span>
                </p>
                <span className="text-[9px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded mt-1 inline-block">
                  Shared Family Pool
                </span>
              </div>
              <div className="p-3 bg-amber-50 text-amber-600 rounded-xl">
                <HeartPulse className="h-5 w-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Default Family Cap / Emp</p>
                <p className="text-xl font-extrabold text-slate-800 mt-1">
                  {medicalPolicy.defaultFamilyAllocationETB.toLocaleString()} <span className="text-xs font-semibold text-slate-500">ETB</span>
                </p>
                <span className="text-[9px] font-semibold text-slate-500 block mt-1">
                  Aggregated per Employee
                </span>
              </div>
              <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl">
                <Award className="h-5 w-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Active Dependents</p>
                <p className="text-xl font-extrabold text-slate-800 mt-1">
                  {totalMetrics.activeFamilyMembersCount} Members
                </p>
                <span className="text-[9px] font-semibold text-slate-500 block mt-1">
                  Linked Family Records
                </span>
              </div>
              <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
                <Users className="h-5 w-5" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Recent Expense Claims Table */}
            <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="p-4 border-b bg-slate-50 flex items-center justify-between">
                <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <FileText className="h-4 w-4 text-rose-600" /> Recent Medical Expense Claims
                </h3>
                <button
                  onClick={() => changeSubTab("claims")}
                  className="text-xs font-bold text-sky-600 hover:underline flex items-center gap-1"
                >
                  View All Claims <ChevronRight className="h-3 w-3" />
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50/50 text-[10px] font-bold text-slate-400 uppercase border-b">
                      <th className="p-3">Employee</th>
                      <th className="p-3">Beneficiary</th>
                      <th className="p-3">Service &amp; Facility</th>
                      <th className="p-3 text-right">Amount (ETB)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {medicalExpenses.filter(m => isRecordInScope(m.employeeId)).length === 0 ? (
                      <tr>
                        <td colSpan={4} className="p-8 text-center text-slate-400 font-medium">
                          No medical expense claims logged yet.
                        </td>
                      </tr>
                    ) : (
                      medicalExpenses.filter(m => isRecordInScope(m.employeeId)).slice(0, 5).map(m => (
                        <tr key={m.id} className="hover:bg-slate-50/50">
                          <td className="p-3">
                            <span className="font-bold text-slate-800 block">{m.employeeName}</span>
                            <span className="text-[10px] text-primary-custom font-bold">{m.employeeId}</span>
                          </td>
                          <td className="p-3">
                            <span className="font-semibold text-slate-800 block">{m.beneficiaryName}</span>
                            <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded inline-block ${
                              m.beneficiaryType === "Employee" ? "bg-blue-50 text-blue-700 border border-blue-200" : "bg-purple-50 text-purple-700 border border-purple-200"
                            }`}>
                              {m.beneficiaryType} ({m.relationship})
                            </span>
                          </td>
                          <td className="p-3 text-slate-600">
                            <span className="font-semibold text-slate-700 block max-w-[200px] truncate" title={m.medicalService}>
                              {m.medicalService}
                            </span>
                            <span className="text-[10px] text-slate-400 block">{m.facilityName} • {m.expenseDate}</span>
                          </td>
                          <td className="p-3 text-right font-extrabold text-slate-900">
                            {m.amountETB.toLocaleString()} ETB
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Employee Family Allocation Overview Card */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-2xs p-5 space-y-4">
              <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <Award className="h-4 w-4 text-amber-500" /> Family Allocation Summary
              </h3>
              <div className="space-y-3 max-h-[300px] overflow-y-auto">
                {employeeMedicalSummaries.map(s => {
                  const pct = Math.min(100, Math.round((s.familyExpenses / s.allocatedFamilyLimit) * 100));
                  return (
                    <div key={s.employeeId} className="p-3 bg-slate-50 border rounded-lg space-y-1.5">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-bold text-slate-800">{s.fullName}</span>
                        <span className="text-[10px] font-extrabold text-primary-custom">{s.employeeId}</span>
                      </div>
                      <div className="flex justify-between items-center text-[10px] text-slate-500 font-medium">
                        <span>Utilized: <strong className="text-amber-700">{s.familyExpenses.toLocaleString()} ETB</strong></span>
                        <span>Remaining: <strong className="text-emerald-700">{s.remainingAllocation.toLocaleString()} ETB</strong></span>
                      </div>
                      <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${pct > 90 ? "bg-rose-500" : pct > 60 ? "bg-amber-500" : "bg-emerald-500"}`}
                          style={{ width: `${Math.max(4, pct)}%` }}
                        ></div>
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
      {/* SUBMENU 2: EXPENSE CLAIMS REGISTER */}
      {/* ========================================== */}
      {activeSubTab === "claims" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="bg-white border rounded-xl p-4 shadow-2xs flex flex-col md:flex-row justify-between items-center gap-3">
            <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto flex-1">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search Employee, Beneficiary, Facility, Invoice #..."
                  value={claimSearchTerm}
                  onChange={(e) => setClaimSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 border rounded-lg text-xs ring-primary-custom"
                />
              </div>

              <select
                value={claimBeneficiaryFilter}
                onChange={(e) => setClaimBeneficiaryFilter(e.target.value)}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Beneficiary Types</option>
                <option value="Employee">Employee Only</option>
                <option value="Family Member">Family Member Only</option>
              </select>
            </div>

            <div className="flex items-center gap-2 w-full md:w-auto justify-end">
              {canCreateClaim && (
                <button
                  onClick={handleOpenClaimAdd}
                  className="px-3.5 py-1.5 bg-primary-custom text-white text-xs font-bold rounded-lg hover:opacity-95 flex items-center gap-1"
                >
                  <Plus className="h-3.5 w-3.5 text-accent-custom" /> Record Expense Claim
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Beneficiary</th>
                    <th className="px-4 py-3">Medical Service</th>
                    <th className="px-4 py-3">Facility / Hospital</th>
                    <th className="px-4 py-3">Invoice # &amp; Date</th>
                    <th className="px-4 py-3 text-right">Amount (ETB)</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-center">Receipt</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {medicalExpenses.filter(m => {
                    if (!isRecordInScope(m.employeeId)) {
                      return false;
                    }
                    const matchSearch = 
                      m.employeeName.toLowerCase().includes(claimSearchTerm.toLowerCase()) ||
                      m.employeeId.toLowerCase().includes(claimSearchTerm.toLowerCase()) ||
                      m.beneficiaryName.toLowerCase().includes(claimSearchTerm.toLowerCase()) ||
                      m.facilityName.toLowerCase().includes(claimSearchTerm.toLowerCase()) ||
                      m.invoiceNumber.toLowerCase().includes(claimSearchTerm.toLowerCase());
                    const matchBen = claimBeneficiaryFilter ? m.beneficiaryType === claimBeneficiaryFilter : true;
                    return matchSearch && matchBen;
                  }).length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-slate-400 font-medium">
                        No medical expense claims match the current filters.
                      </td>
                    </tr>
                  ) : (
                    medicalExpenses.filter(m => {
                      if (!isRecordInScope(m.employeeId)) {
                        return false;
                      }
                      const matchSearch = 
                        m.employeeName.toLowerCase().includes(claimSearchTerm.toLowerCase()) ||
                        m.employeeId.toLowerCase().includes(claimSearchTerm.toLowerCase()) ||
                        m.beneficiaryName.toLowerCase().includes(claimSearchTerm.toLowerCase()) ||
                        m.facilityName.toLowerCase().includes(claimSearchTerm.toLowerCase()) ||
                        m.invoiceNumber.toLowerCase().includes(claimSearchTerm.toLowerCase());
                      const matchBen = claimBeneficiaryFilter ? m.beneficiaryType === claimBeneficiaryFilter : true;
                      return matchSearch && matchBen;
                    }).map(m => {
                      const claimSt = m.status || "Pending";
                      const canEditThisClaim =
                        canEditClaim &&
                        (!isEmployee || (claimSt === "Pending" && m.employeeId === myEmployee?.employeeId));
                      return (
                      <tr key={m.id} className="hover:bg-slate-50/50">
                        <td className="px-4 py-3">
                          <span className="font-bold text-slate-800 block">{m.employeeName}</span>
                          <span className="text-[10px] font-bold text-primary-custom">{m.employeeId}</span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-semibold text-slate-800 block">{m.beneficiaryName}</span>
                          <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded inline-block ${
                            m.beneficiaryType === "Employee" ? "bg-blue-50 text-blue-700 border border-blue-200" : "bg-purple-50 text-purple-700 border border-purple-200"
                          }`}>
                            {m.beneficiaryType} ({m.relationship})
                          </span>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-700 max-w-[180px] truncate" title={m.medicalService}>
                          {m.medicalService}
                        </td>
                        <td className="px-4 py-3 text-slate-600 font-medium">{m.facilityName}</td>
                        <td className="px-4 py-3 text-slate-600">
                          <span className="font-bold text-slate-800 block">{m.invoiceNumber}</span>
                          <span className="text-[10px] text-slate-400">{m.expenseDate}</span>
                        </td>
                        <td className="px-4 py-3 text-right font-extrabold text-slate-900">
                          {m.amountETB.toLocaleString()} ETB
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            claimSt === "Approved"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : claimSt === "Paid"
                                ? "bg-sky-50 text-sky-700 border-sky-200"
                                : claimSt === "Rejected"
                                  ? "bg-rose-50 text-rose-700 border-rose-200"
                                  : "bg-amber-50 text-amber-700 border-amber-200"
                          }`}>
                            {claimSt}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          {m.supportingDocumentUrl ? (
                            <a
                              href={m.supportingDocumentUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1 text-sky-600 hover:text-sky-800 inline-block"
                              title="View Supporting Receipt"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          ) : (
                            <span className="text-slate-300 text-[10px]">-</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                          {(canEditThisClaim || canDelete) ? (
                            <>
                              {canEditThisClaim && (
                                <button
                                  onClick={() => handleOpenClaimEdit(m)}
                                  className="p-1 text-slate-400 hover:text-amber-600 hover:bg-slate-100 rounded"
                                  title="Edit Claim"
                                >
                                  <Edit className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  onClick={() => handleDeleteClaim(m)}
                                  className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded"
                                  title="Delete Claim"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </>
                          ) : isEmployee && canEditClaim ? (
                            <span
                              title="Only Pending claims can be edited."
                              className="text-[10px] text-slate-400 inline-flex items-center gap-1"
                            >
                              <Lock className="h-3 w-3" /> Locked
                            </span>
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
      {/* SUBMENU 3: FAMILY MEMBERS REGISTRY */}
      {/* ========================================== */}
      {activeSubTab === "family" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="bg-white border rounded-xl p-4 shadow-2xs flex flex-col md:flex-row justify-between items-center gap-3">
            <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto flex-1">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search Employee ID, Family Name..."
                  value={famSearchTerm}
                  onChange={(e) => setFamSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 border rounded-lg text-xs ring-primary-custom"
                />
              </div>

              <select
                value={famRelFilter}
                onChange={(e) => setFamRelFilter(e.target.value)}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Relationships</option>
                <option value="Spouse">Spouse</option>
                <option value="Child">Child</option>
                <option value="Parent">Parent</option>
                <option value="Dependent">Dependent</option>
                <option value="Other">Other</option>
              </select>

              <select
                value={famStatusFilter}
                onChange={(e) => setFamStatusFilter(e.target.value)}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold"
              >
                <option value="">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>

            <div className="flex items-center gap-2 w-full md:w-auto justify-end">
              {canCreateFamily && (
                <button
                  onClick={() => handleOpenFamAdd()}
                  className="px-3.5 py-1.5 bg-primary-custom text-white text-xs font-bold rounded-lg hover:opacity-95 flex items-center gap-1"
                >
                  <UserPlus className="h-3.5 w-3.5 text-accent-custom" /> Register Family Member
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Family Member Name</th>
                    <th className="px-4 py-3">Relationship</th>
                    <th className="px-4 py-3">Gender &amp; DOB</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3 text-center">Medical Eligibility</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-right font-extrabold">Total Expenses (ETB)</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {familyMembers.filter(f => {
                    if (!isRecordInScope(f.employeeId)) return false;
                    const emp = employees.find(e => e.employeeId === f.employeeId);
                    const matchSearch = 
                      f.fullName.toLowerCase().includes(famSearchTerm.toLowerCase()) ||
                      f.employeeId.toLowerCase().includes(famSearchTerm.toLowerCase()) ||
                      (emp?.fullName || "").toLowerCase().includes(famSearchTerm.toLowerCase());
                    const matchRel = famRelFilter ? f.relationship === famRelFilter : true;
                    const matchStat = famStatusFilter ? f.status === famStatusFilter : true;
                    return matchSearch && matchRel && matchStat;
                  }).length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-slate-400 font-medium">
                        No family members registered match current search.
                      </td>
                    </tr>
                  ) : (
                    familyMembers.filter(f => {
                      if (!isRecordInScope(f.employeeId)) return false;
                      const emp = employees.find(e => e.employeeId === f.employeeId);
                      const matchSearch = 
                        f.fullName.toLowerCase().includes(famSearchTerm.toLowerCase()) ||
                        f.employeeId.toLowerCase().includes(famSearchTerm.toLowerCase()) ||
                        (emp?.fullName || "").toLowerCase().includes(famSearchTerm.toLowerCase());
                      const matchRel = famRelFilter ? f.relationship === famRelFilter : true;
                      const matchStat = famStatusFilter ? f.status === famStatusFilter : true;
                      return matchSearch && matchRel && matchStat;
                    }).map(f => {
                      const emp = employees.find(e => e.employeeId === f.employeeId);
                      const famExpenses = medicalExpenses
                        .filter(m => m.familyMemberId === f.id)
                        .reduce((sum, m) => sum + m.amountETB, 0);
                      return (
                        <tr key={f.id} className="hover:bg-slate-50/50">
                          <td className="px-4 py-3">
                            <span className="font-bold text-slate-800 block">{emp?.fullName || f.employeeId}</span>
                            <span className="text-[10px] font-bold text-primary-custom">{f.employeeId}</span>
                          </td>
                          <td className="px-4 py-3 font-bold text-slate-800">{f.fullName}</td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-0.5 bg-slate-100 text-slate-800 font-bold rounded-full text-[10px]">
                              {f.relationship}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            <span>{f.gender}</span> • <span className="font-semibold">{f.dob}</span>
                          </td>
                          <td className="px-4 py-3 text-slate-500 font-medium">{f.phoneNumber || "-"}</td>
                          <td className="px-4 py-3 text-center">
                            {f.medicalEligibility ? (
                              <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 font-bold rounded-full text-[10px] border border-emerald-200">
                                Eligible
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 bg-rose-50 text-rose-700 font-bold rounded-full text-[10px] border border-rose-200">
                                Ineligible
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              f.status === "Active" ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-slate-100 text-slate-500"
                            }`}>
                              {f.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-extrabold text-slate-900">
                            {famExpenses.toLocaleString()} ETB
                          </td>
                          <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                            {(canEditFamily || canDelete) ? (
                              <>
                                {canEditFamily && (
                                  <>
                                    <button
                                      onClick={() => handleOpenFamEdit(f)}
                                      className="p-1 text-slate-400 hover:text-amber-600 hover:bg-slate-100 rounded"
                                      title="Edit Details"
                                    >
                                      <Edit className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      onClick={() => handleToggleFamStatus(f)}
                                      className={`p-1 rounded ${f.status === "Active" ? "text-slate-400 hover:text-rose-600 hover:bg-rose-50" : "text-slate-400 hover:text-emerald-600 hover:bg-emerald-50"}`}
                                      title={f.status === "Active" ? "Deactivate" : "Activate"}
                                    >
                                      <ShieldAlert className="h-3.5 w-3.5" />
                                    </button>
                                  </>
                                )}
                                {canDelete && (
                                  <button
                                    onClick={() => {
                                      setConfirmState({
                                        isOpen: true,
                                        title: "Delete Family Member",
                                        message: (
                                          <span>
                                            Permanently remove registered dependent <strong>{f.fullName}</strong> ({f.relationship})?
                                          </span>
                                        ),
                                        confirmText: "Delete Member",
                                        variant: "danger",
                                        onConfirm: async () => {
                                          const ok = onDeleteFamilyMember ? await onDeleteFamilyMember(f.id) : false;
                                          if (ok) {
                                            toast.showSuccess(`Removed family member ${f.fullName}.`, "Record Deleted");
                                          }
                                          setConfirmState(null);
                                        }
                                      });
                                    }}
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
      {/* SUBMENU 4: POLICY CONFIGURATION */}
      {/* ========================================== */}
      {activeSubTab === "policy" && canViewSub("policy") && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs p-5 space-y-4 max-w-2xl">
            <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2 border-b pb-3">
              <Settings className="h-4 w-4 text-primary-custom" /> Medical Benefit Policy Configuration
            </h3>

            <form noValidate onSubmit={handleSavePolicySubmit} className="space-y-4">
              <ValidationSummary errors={polErrors} />
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">
                  Default Family Aggregate Medical Allocation (ETB) *
                </label>
                <input
                  type="number"
                  data-field="policyAllocation"
                  value={polDefaultAlloc}
                  onChange={(e) => {
                    setPolDefaultAlloc(Number(e.target.value));
                    setPolErrors((prev) => {
                      const next = { ...prev };
                      delete next.policyAllocation;
                      return next;
                    });
                  }}
                  readOnly={!canEdit}
                  className={fieldInputClass(!!polErrors.policyAllocation, "w-full px-3 py-2 border rounded-lg text-xs font-bold ring-primary-custom read-only:bg-slate-50")}
                />
                <FormFieldError error={polErrors.policyAllocation} />
                <span className="text-[10px] text-slate-400 block font-medium">
                  This aggregate allocation applies per employee and is shared across all registered family dependents.
                </span>
              </div>

              <div className="p-3 bg-slate-50 border rounded-lg space-y-2 text-xs">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span className="font-bold text-slate-800">Employee Tier: Unlimited Allocation</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Medical expenses incurred directly by employees are unlimited and do not reduce the family aggregate allocation pool.
                </p>
              </div>

              <div className="space-y-2 pt-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={polReqInvoice}
                    disabled={!canEdit}
                    onChange={(e) => setPolReqInvoice(e.target.checked)}
                  />
                  <span>Enforce Mandatory Invoice / Receipt Number for All Claims</span>
                </label>
              </div>

              <div className="flex justify-end pt-3 border-t">
                {canEdit ? (
                  <button
                    type="submit"
                    className="px-4 py-2 bg-primary-custom text-white font-bold text-xs rounded-lg hover:opacity-95 flex items-center gap-1.5"
                  >
                    <Save className="h-4 w-4 text-accent-custom" /> Save Policy Configuration
                  </button>
                ) : (
                  <div className="w-full flex items-center gap-2 text-xs font-semibold text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>Read-Only Mode: Benefit policy settings are locked.</span>
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU 5: MEDICAL REPORTS */}
      {/* ========================================== */}
      {activeSubTab === "reports" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="bg-white border rounded-xl p-4 shadow-2xs flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 no-print">
            <div className="flex items-center gap-2">
              <span className="p-1.5 bg-rose-50 text-rose-600 rounded-lg">
                <FileSpreadsheet className="h-4 w-4" />
              </span>
              <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">Medical Expense Compliance &amp; Audit Reports</h3>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-end">
              <select
                value={reportView}
                onChange={(e) => setReportView(e.target.value as any)}
                className="px-3 py-1.5 border rounded-lg text-xs bg-white font-bold text-slate-800"
              >
                <option value="summary">Employee Family Allocation Summary</option>
                <option value="claims">All Medical Expense Claims Log</option>
              </select>

              {canPrint && (
                <ReportPrintButton
                  printData={buildMedicalReportPayload}
                  companyConfig={companyConfig}
                  id="btn-print-medical-report"
                />
              )}
              {canExport && (
                <>
                  <ReportPDFExportButton
                    reportData={buildMedicalReportPayload}
                    companyConfig={companyConfig}
                    id="btn-pdf-medical-report"
                  />
                  <button
                    type="button"
                    onClick={handleExportCSV}
                    className="px-3 py-1.5 bg-emerald-600 text-white font-bold text-xs rounded-lg hover:bg-emerald-700 flex items-center gap-1.5 shadow-2xs"
                  >
                    <Download className="h-3.5 w-3.5" /> Export Excel
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="bg-white border rounded-xl p-6 sm:p-8 shadow-2xs printable-canvas">
            <CompanyReportHeader
              companyConfig={companyConfig}
              reportTitle={reportView === "summary" ? "Medical Expense Allocation Summary Report" : "Medical Expense Claims Audit Log"}
              reportSubtitle="Ethiopian Reinsurance S.C. Staff &amp; Family Medical Benefit Compliance"
              generatedBy={currentUser?.fullName || currentUser?.email}
            />

            <div className="overflow-x-auto">
              {reportView === "summary" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase">
                      <th className="p-3 border-r">Employee ID</th>
                      <th className="p-3 border-r">Employee Name</th>
                      <th className="p-3 border-r">Department</th>
                      <th className="p-3 border-r text-right">Emp Medical (ETB)</th>
                      <th className="p-3 border-r text-right">Family Medical (ETB)</th>
                      <th className="p-3 border-r text-right">Total Expenses (ETB)</th>
                      <th className="p-3 border-r text-right">Configured Family Cap</th>
                      <th className="p-3 text-right bg-slate-100 font-extrabold">Remaining Family Pool</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {employeeMedicalSummaries.map(s => {
                      const dObj = departments.find(d => d.id === s.departmentId);
                      return (
                        <tr key={s.employeeId} className="hover:bg-slate-50">
                          <td className="p-3 border-r font-bold text-primary-custom">{s.employeeId}</td>
                          <td className="p-3 border-r font-semibold text-slate-800">{s.fullName}</td>
                          <td className="p-3 border-r text-slate-500 font-medium">{dObj?.name || "N/A"}</td>
                          <td className="p-3 border-r text-right text-blue-700 font-bold">{s.empExpenses.toLocaleString()} ETB</td>
                          <td className="p-3 border-r text-right text-amber-700 font-bold">{s.familyExpenses.toLocaleString()} ETB</td>
                          <td className="p-3 border-r text-right font-extrabold text-slate-900">{s.totalExpenses.toLocaleString()} ETB</td>
                          <td className="p-3 border-r text-right text-slate-600 font-semibold">{s.allocatedFamilyLimit.toLocaleString()} ETB</td>
                          <td className="p-3 text-right font-extrabold bg-slate-50 text-emerald-700">{s.remainingAllocation.toLocaleString()} ETB</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {employeeMedicalSummaries.length > 0 && (
                    <tfoot>
                      <tr className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-slate-900">
                        <td className="p-3 border-r" colSpan={3}>TOTAL ({employeeMedicalSummaries.length} Employees)</td>
                        <td className="p-3 border-r text-right">{employeeMedicalSummaries.reduce((s, x) => s + x.empExpenses, 0).toLocaleString()} ETB</td>
                        <td className="p-3 border-r text-right">{employeeMedicalSummaries.reduce((s, x) => s + x.familyExpenses, 0).toLocaleString()} ETB</td>
                        <td className="p-3 border-r text-right">{employeeMedicalSummaries.reduce((s, x) => s + x.totalExpenses, 0).toLocaleString()} ETB</td>
                        <td className="p-3 border-r text-right"></td>
                        <td className="p-3 text-right">{employeeMedicalSummaries.reduce((s, x) => s + x.remainingAllocation, 0).toLocaleString()} ETB</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              )}

              {reportView === "claims" && (
                <table className="w-full text-left text-xs border-collapse border">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase">
                      <th className="p-3 border-r">Claim ID</th>
                      <th className="p-3 border-r">Employee ID</th>
                      <th className="p-3 border-r">Beneficiary</th>
                      <th className="p-3 border-r">Medical Service</th>
                      <th className="p-3 border-r">Facility</th>
                      <th className="p-3 border-r">Invoice #</th>
                      <th className="p-3 border-r">Date</th>
                      <th className="p-3 text-right">Amount (ETB)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {scopedMedicalExpenses.map(m => (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="p-3 border-r font-bold text-primary-custom">{m.id}</td>
                        <td className="p-3 border-r font-semibold text-slate-800">{m.employeeId}</td>
                        <td className="p-3 border-r font-semibold text-slate-800">{m.beneficiaryName} ({m.relationship})</td>
                        <td className="p-3 border-r text-slate-600">{m.medicalService}</td>
                        <td className="p-3 border-r text-slate-600">{m.facilityName}</td>
                        <td className="p-3 border-r font-bold text-slate-800">{m.invoiceNumber}</td>
                        <td className="p-3 border-r text-slate-500">{m.expenseDate}</td>
                        <td className="p-3 text-right font-extrabold text-slate-900">{m.amountETB.toLocaleString()} ETB</td>
                      </tr>
                    ))}
                  </tbody>
                  {scopedMedicalExpenses.length > 0 && (
                    <tfoot>
                      <tr className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-slate-900">
                        <td className="p-3 border-r" colSpan={7}>TOTAL ({scopedMedicalExpenses.length} Claims)</td>
                        <td className="p-3 text-right">{scopedMedicalExpenses.reduce((s, m) => s + m.amountETB, 0).toLocaleString()} ETB</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL: EXPENSE CLAIM REGISTRATION */}
      {/* ========================================== */}
      {claimModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-5 py-3.5 border-b flex justify-between items-center">
              <h3 className="font-extrabold text-xs uppercase tracking-wider">
                {selectedClaim ? "Edit Medical Expense Claim" : "Record Medical Expense Claim"}
              </h3>
              <button onClick={() => setClaimModalOpen(false)} className="text-white/80 hover:text-white rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form noValidate onSubmit={handleSaveClaimSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              <ValidationSummary errors={claimFieldErrors} message={claimError} />
              {claimSuccess && (
                <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold">
                  {claimSuccess}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Select Employee *</label>
                  <select
                    data-field="claimEmpId"
                    value={claimEmpId}
                    disabled={isEmployee}
                    onChange={(e) => {
                      setClaimEmpId(e.target.value);
                      clearClaimFieldError("claimEmpId");
                      clearClaimFieldError("claimFamilyMemberId");
                      const fams = familyMembers.filter(f => f.employeeId === e.target.value && f.status === "Active");
                      setClaimFamilyMemberId(fams[0]?.id || "");
                    }}
                    className={fieldInputClass(!!claimFieldErrors.claimEmpId, "w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white disabled:bg-slate-100 disabled:text-slate-600")}
                  >
                    <option value="">-- Select Employee --</option>
                    {activeEmployees.map(e => (
                      <option key={e.employeeId} value={e.employeeId}>{e.fullName} ({e.employeeId})</option>
                    ))}
                  </select>
                  <FormFieldError error={claimFieldErrors.claimEmpId} />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Beneficiary Type *</label>
                  <select
                    value={claimBenType}
                    onChange={(e) => {
                      setClaimBenType(e.target.value as any);
                      clearClaimFieldError("claimFamilyMemberId");
                      clearClaimFieldError("claimAmount");
                    }}
                    className="w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                  >
                    <option value="Family Member">Family Member</option>
                    <option value="Employee">Employee (Self)</option>
                  </select>
                </div>
              </div>

              {claimBenType === "Family Member" && (
                <div className="space-y-1 bg-slate-50 p-3 rounded-lg border">
                  <label className="block text-xs font-bold text-slate-700 mb-1">Select Family Beneficiary *</label>
                  {availableFamilyMembers.length === 0 ? (
                    <div className="text-xs text-rose-600 font-semibold flex items-center justify-between">
                      <span>No eligible active family members registered for this employee.</span>
                      <button
                        type="button"
                        onClick={() => {
                          setClaimModalOpen(false);
                          handleOpenFamAdd(claimEmpId);
                        }}
                        className="underline text-sky-600 text-[11px]"
                      >
                        Register Member
                      </button>
                    </div>
                  ) : (
                    <select
                      data-field="claimFamilyMemberId"
                      value={claimFamilyMemberId}
                      onChange={(e) => {
                        setClaimFamilyMemberId(e.target.value);
                        clearClaimFieldError("claimFamilyMemberId");
                      }}
                      className={fieldInputClass(!!claimFieldErrors.claimFamilyMemberId, "w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white")}
                    >
                      <option value="">-- Select Family Member --</option>
                      {availableFamilyMembers.map(f => (
                        <option key={f.id} value={f.id}>
                          {f.fullName} ({f.relationship} • DOB: {f.dob})
                        </option>
                      ))}
                    </select>
                  )}
                  <FormFieldError error={claimFieldErrors.claimFamilyMemberId} />
                </div>
              )}

              {/* Allocation Preview Widget */}
              {claimBenType === "Family Member" && claimEmpId && (
                <div className="bg-amber-50 border border-amber-200 p-2.5 rounded-lg text-xs flex justify-between items-center text-amber-900 font-medium">
                  <div>
                    <span className="block text-[9px] uppercase font-bold text-amber-700">Family Allocation Pool</span>
                    <span className="font-extrabold">{selectedEmpFamilyAllocationState.allocated.toLocaleString()} ETB</span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[9px] uppercase font-bold text-amber-700">Remaining Available</span>
                    <span className="font-extrabold text-emerald-800 text-sm">{selectedEmpFamilyAllocationState.remaining.toLocaleString()} ETB</span>
                  </div>
                </div>
              )}

              {claimBenType === "Employee" && (
                <div className="bg-blue-50 border border-blue-200 p-2.5 rounded-lg text-xs text-blue-900 font-medium flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-blue-600 shrink-0" />
                  <span>Employee tier: Covered under <strong>Unlimited Medical Allocation Policy</strong>.</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1 col-span-2">
                  <label className="block text-xs font-bold text-slate-700">Medical Service / Treatment Description *</label>
                  <input
                    type="text"
                    data-field="claimService"
                    value={claimService}
                    onChange={(e) => {
                      setClaimService(e.target.value);
                      clearClaimFieldError("claimService");
                    }}
                    placeholder="e.g. Outpatient Consultation, Prescriptions, Dental..."
                    className={fieldInputClass(!!claimFieldErrors.claimService, "w-full px-3 py-1.5 border rounded-lg text-xs font-medium")}
                  />
                  <FormFieldError error={claimFieldErrors.claimService} />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Hospital / Clinic Name *</label>
                  <input
                    type="text"
                    data-field="claimFacility"
                    value={claimFacility}
                    onChange={(e) => {
                      setClaimFacility(e.target.value);
                      clearClaimFieldError("claimFacility");
                    }}
                    placeholder="e.g. Nordic Medical Centre"
                    className={fieldInputClass(!!claimFieldErrors.claimFacility, "w-full px-3 py-1.5 border rounded-lg text-xs font-medium")}
                  />
                  <FormFieldError error={claimFieldErrors.claimFacility} />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Expense Date *</label>
                  <input
                    type="date"
                    data-field="claimDate"
                    value={claimDate}
                    onChange={(e) => {
                      setClaimDate(e.target.value);
                      clearClaimFieldError("claimDate");
                    }}
                    className={fieldInputClass(!!claimFieldErrors.claimDate, "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                  />
                  <FormFieldError error={claimFieldErrors.claimDate} />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Invoice / Receipt Number *</label>
                  <input
                    type="text"
                    data-field="claimInvoice"
                    value={claimInvoiceNo}
                    onChange={(e) => {
                      setClaimInvoiceNo(e.target.value);
                      clearClaimFieldError("claimInvoice");
                    }}
                    placeholder="e.g. INV-99012"
                    className={fieldInputClass(!!claimFieldErrors.claimInvoice, "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                  />
                  <FormFieldError error={claimFieldErrors.claimInvoice} />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Expense Amount (ETB) *</label>
                  <input
                    type="number"
                    data-field="claimAmount"
                    value={claimAmount}
                    onChange={(e) => {
                      setClaimAmount(e.target.value === "" ? "" : Number(e.target.value));
                      clearClaimFieldError("claimAmount");
                    }}
                    placeholder="0.00"
                    className={fieldInputClass(!!claimFieldErrors.claimAmount, "w-full px-3 py-1.5 border rounded-lg text-xs font-extrabold text-slate-900")}
                  />
                  <FormFieldError error={claimFieldErrors.claimAmount} />
                </div>
              </div>

              {canApprove && !isEmployee && (
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Claim Review Status</label>
                  <select
                    value={claimStatus}
                    onChange={(e) => setClaimStatus(e.target.value as MedicalClaimStatus)}
                    className="w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Approved">Approved</option>
                    <option value="Paid">Paid</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                </div>
              )}

              {/* Overdraft Admin Bypass Option */}
              {claimBenType === "Family Member" && Number(claimAmount) > selectedEmpFamilyAllocationState.remaining && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 space-y-1">
                  <p className="font-bold flex items-center gap-1">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    Claim amount exceeds remaining family allocation of {selectedEmpFamilyAllocationState.remaining.toLocaleString()} ETB.
                  </p>
                  {canApprove ? (
                    <label className="flex items-center gap-2 mt-2 cursor-pointer border-t pt-2 border-amber-200">
                      <input
                        type="checkbox"
                        checked={claimAdminBypass}
                        onChange={(e) => {
                          setClaimAdminBypass(e.target.checked);
                          clearClaimFieldError("claimAmount");
                        }}
                      />
                      <span className="font-bold text-slate-800">Bypass Allocation Limit (Admin Override Exemption)</span>
                    </label>
                  ) : (
                    <p className="text-[10px] text-slate-500 font-semibold">
                      * Only users with approval privileges can authorize claims exceeding the remaining family allocation pool.
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700">Supporting Invoice / Receipt (Upload or URL)</label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={claimDocUrl}
                    onChange={(e) => setClaimDocUrl(e.target.value)}
                    placeholder="https://... or upload file to Firebase Storage"
                    className="flex-1 px-3 py-1.5 border rounded-lg text-xs"
                  />
                  <label className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0">
                    {claimDocUploading ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary-custom" />
                    ) : (
                      <Upload className="h-3.5 w-3.5 text-primary-custom" />
                    )}
                    <span>{claimDocUploading ? "Uploading..." : "Upload Receipt"}</span>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={handleReceiptFileUpload}
                      disabled={claimDocUploading}
                      className="hidden"
                    />
                  </label>
                </div>
                {claimDocUploadStatus && (
                  <p className="text-[11px] font-semibold text-emerald-700">{claimDocUploadStatus}</p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setClaimModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingClaim || claimDocUploading}
                  className="px-3.5 py-1.5 text-xs font-extrabold text-white bg-primary-custom hover:opacity-95 rounded-lg flex items-center gap-1 disabled:opacity-50"
                >
                  <Save className="h-4 w-4 text-accent-custom" />
                  <span>{isSavingClaim ? "Saving..." : "Save Claim Record"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL: FAMILY MEMBER REGISTRATION */}
      {/* ========================================== */}
      {famModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-5 py-3.5 border-b flex justify-between items-center">
              <h3 className="font-extrabold text-xs uppercase tracking-wider">
                {selectedFam ? "Edit Family Member Record" : "Register Family Member"}
              </h3>
              <button onClick={() => setFamModalOpen(false)} className="text-white/80 hover:text-white rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form noValidate onSubmit={handleSaveFamSubmit} className="p-5 space-y-4">
              <ValidationSummary errors={famFieldErrors} message={famError} />
              {famSuccess && (
                <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold">
                  {famSuccess}
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Link to Employee *</label>
                <select
                  data-field="famEmpId"
                  value={famEmpId}
                  disabled={isEmployee}
                  onChange={(e) => {
                    setFamEmpId(e.target.value);
                    clearFamFieldError("famEmpId");
                  }}
                  className={fieldInputClass(!!famFieldErrors.famEmpId, "w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white disabled:bg-slate-100 disabled:text-slate-600")}
                >
                  <option value="">-- Select Employee --</option>
                  {activeEmployees.map(e => (
                    <option key={e.employeeId} value={e.employeeId}>{e.fullName} ({e.employeeId})</option>
                  ))}
                </select>
                <FormFieldError error={famFieldErrors.famEmpId} />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Family Member Full Name *</label>
                <input
                  type="text"
                  data-field="famFullName"
                  value={famFullName}
                  onChange={(e) => {
                    setFamFullName(e.target.value);
                    clearFamFieldError("famFullName");
                  }}
                  placeholder="Full name of dependent/family member"
                  className={fieldInputClass(!!famFieldErrors.famFullName, "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                />
                <FormFieldError error={famFieldErrors.famFullName} />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Relationship *</label>
                  <select
                    data-field="famRelationship"
                    value={famRelationship}
                    onChange={(e) => {
                      setFamRelationship(e.target.value as any);
                      clearFamFieldError("famRelationship");
                    }}
                    className={fieldInputClass(!!famFieldErrors.famRelationship, "w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white")}
                  >
                    <option value="Spouse">Spouse</option>
                    <option value="Child">Child</option>
                    <option value="Parent">Parent</option>
                    <option value="Dependent">Dependent</option>
                    <option value="Other">Other</option>
                  </select>
                  <FormFieldError error={famFieldErrors.famRelationship} />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Gender *</label>
                  <select
                    data-field="famGender"
                    value={famGender}
                    onChange={(e) => {
                      setFamGender(e.target.value as any);
                      clearFamFieldError("famGender");
                    }}
                    className={fieldInputClass(!!famFieldErrors.famGender, "w-full px-3 py-1.5 border rounded-lg text-xs font-bold bg-white")}
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                  </select>
                  <FormFieldError error={famFieldErrors.famGender} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Date of Birth *</label>
                  <input
                    type="date"
                    data-field="famDob"
                    value={famDob}
                    onChange={(e) => {
                      setFamDob(e.target.value);
                      clearFamFieldError("famDob");
                    }}
                    className={fieldInputClass(!!famFieldErrors.famDob, "w-full px-3 py-1.5 border rounded-lg text-xs font-bold")}
                  />
                  <FormFieldError error={famFieldErrors.famDob} />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Phone Number (Optional)</label>
                  <input
                    type="text"
                    data-field="famPhone"
                    value={famPhone}
                    onChange={(e) => {
                      setFamPhone(e.target.value);
                      clearFamFieldError("famPhone");
                    }}
                    placeholder="+251-9..."
                    className={fieldInputClass(!!famFieldErrors.famPhone, "w-full px-3 py-1.5 border rounded-lg text-xs")}
                  />
                  <FormFieldError error={famFieldErrors.famPhone} />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={famEligibility}
                    onChange={(e) => setFamEligibility(e.target.checked)}
                  />
                  <span>Medical Benefit Eligible</span>
                </label>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-700">Status:</span>
                  <select
                    value={famStatus}
                    onChange={(e) => setFamStatus(e.target.value as any)}
                    className="px-2 py-1 border rounded text-xs font-bold bg-white"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setFamModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingFam}
                  className="px-3.5 py-1.5 text-xs font-extrabold text-white bg-primary-custom hover:opacity-95 rounded-lg flex items-center gap-1 disabled:opacity-50"
                >
                  <Save className="h-4 w-4 text-accent-custom" />
                  <span>{isSavingFam ? "Saving..." : "Save Member Record"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU: INSURANCE & WELFARE BENEFITS */}
      {/* ========================================== */}
      {activeSubTab === "insurance_welfare" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
            <h2 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              <span>Assigned Benefits &amp; Insurance Coverage</span>
            </h2>
            {employeeBenefits.filter((b) => isRecordInScope(b.employeeId)).length === 0 ? (
              <p className="text-xs text-slate-400 py-4">
                No individual benefit enrollments recorded yet. Standard company insurance and welfare plans appear below.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {employeeBenefits
                  .filter((b) => isRecordInScope(b.employeeId))
                  .map((ben) => (
                    <div key={ben.id} className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-slate-800">{ben.benefitName}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {ben.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">{ben.entitlementSummary}</p>
                      <p className="text-[10px] text-slate-400">
                        Category: {ben.benefitCategory}
                        {ben.provider ? ` • Provider: ${ben.provider}` : ""}
                        {ben.coverageAmountETB ? ` • Coverage: ${ben.coverageAmountETB.toLocaleString()} ETB` : ""}
                      </p>
                    </div>
                  ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-2xs">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                Corporate Insurance Plans
              </h3>
              {(companyConfig.benefitsPolicyConfig?.insurancePlans || []).length === 0 ? (
                <p className="text-xs text-slate-400">No corporate insurance plans configured.</p>
              ) : (
                <div className="space-y-3">
                  {companyConfig.benefitsPolicyConfig!.insurancePlans.map((plan) => (
                    <div key={plan.id} className="p-3 bg-slate-50 border rounded-lg space-y-1">
                      <div className="flex justify-between items-center text-xs font-bold text-slate-800">
                        <span>{plan.name}</span>
                        <span className="text-primary-custom">{plan.coverageAmountETB.toLocaleString()} ETB</span>
                      </div>
                      <p className="text-[11px] text-slate-600">{plan.description}</p>
                      <p className="text-[10px] text-slate-400">Provider: {plan.provider} • Eligibility: {plan.eligibility}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-2xs">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                Staff Welfare Benefits
              </h3>
              {(companyConfig.benefitsPolicyConfig?.welfareBenefits || []).length === 0 ? (
                <p className="text-xs text-slate-400">No welfare benefits configured.</p>
              ) : (
                <div className="space-y-3">
                  {companyConfig.benefitsPolicyConfig!.welfareBenefits.map((w) => (
                    <div key={w.id} className="p-3 bg-slate-50 border rounded-lg space-y-1">
                      <div className="flex justify-between items-center text-xs font-bold text-slate-800">
                        <span>{w.name}</span>
                        <span className="text-emerald-700">{w.entitlement}</span>
                      </div>
                      <p className="text-[11px] text-slate-600">{w.description}</p>
                      <p className="text-[10px] text-slate-400">Category: {w.category}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* SUBMENU: MEDICAL REIMBURSEMENT REQUEST (ESS) */}
      {/* ========================================== */}
      {activeSubTab === "reimbursement_request" && isEmployee && myEmployee && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-3xl shadow-2xs">
            <h2 className="text-sm font-extrabold text-slate-800">Submit Medical Reimbursement Request</h2>
            <p className="text-xs text-slate-500">
              Submitted requests are routed to Human Resources for verification and claim settlement.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!onSubmitHRRequest || !currentUser || reimbSubmitting) return;
                if (!reimbService.trim() || !reimbFacility.trim() || !reimbInvoice.trim() || Number(reimbAmount) <= 0) {
                  showToastError("Service, facility, invoice number, and valid positive amount are required.");
                  return;
                }
                const famObj =
                  reimbBeneficiaryType === "Family Member"
                    ? familyMembers.find((f) => f.id === reimbFamilyId && f.employeeId === myEmployee.employeeId)
                    : undefined;
                if (reimbBeneficiaryType === "Family Member" && !famObj) {
                  showToastError("Please select an active linked family member.");
                  return;
                }
                setReimbSubmitting(true);
                try {
                  const nowStamp = new Date().toISOString().replace("T", " ").substring(0, 19);
                  const req: HRRequest = {
                    id: `HRQ_${Date.now()}`,
                    employeeId: myEmployee.employeeId,
                    employeeName: myEmployee.fullName,
                    employeeEmail: myEmployee.email.trim().toLowerCase(),
                    departmentId: myEmployee.departmentId,
                    ownerUid: currentUser.id,
                    requestType: "medical_reimbursement",
                    category: "Medical Reimbursement Claim",
                    subject: `Medical Reimbursement: ${reimbService.trim()} (${Number(reimbAmount).toLocaleString()} ETB)`,
                    description:
                      reimbNotes.trim() ||
                      `Reimbursement request for ${reimbService.trim()} at ${reimbFacility.trim()} (Invoice ${reimbInvoice.trim()})`,
                    medicalReimbursement: {
                      beneficiaryType: reimbBeneficiaryType,
                      familyMemberId: famObj?.id,
                      beneficiaryName: famObj ? famObj.fullName : myEmployee.fullName,
                      relationship: famObj ? famObj.relationship : "Self",
                      medicalService: reimbService.trim(),
                      facilityName: reimbFacility.trim(),
                      expenseDate: reimbDate,
                      invoiceNumber: reimbInvoice.trim(),
                      amountETB: Number(reimbAmount),
                      supportingDocumentUrl: reimbReceiptUrl || undefined,
                    },
                    status: "Pending",
                    submittedDate: nowStamp,
                    updatedDate: nowStamp,
                  };
                  const ok = await onSubmitHRRequest(req);
                  if (ok) {
                    showToastSuccess("Medical reimbursement request submitted to HR.");
                    setReimbService("");
                    setReimbFacility("");
                    setReimbInvoice("");
                    setReimbAmount("");
                    setReimbNotes("");
                    setReimbReceiptUrl("");
                  }
                } finally {
                  setReimbSubmitting(false);
                }
              }}
              className="space-y-4 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Beneficiary Type</label>
                  <select
                    value={reimbBeneficiaryType}
                    onChange={(e) => setReimbBeneficiaryType(e.target.value as any)}
                    className="w-full px-3 py-2 border rounded-lg bg-white"
                  >
                    <option value="Employee">Employee (Self)</option>
                    <option value="Family Member">Registered Family Member</option>
                  </select>
                </div>
                {reimbBeneficiaryType === "Family Member" && (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Family Member *</label>
                    <select
                      value={reimbFamilyId}
                      onChange={(e) => setReimbFamilyId(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg bg-white"
                    >
                      <option value="">-- Select Family Member --</option>
                      {familyMembers
                        .filter((f) => f.employeeId === myEmployee.employeeId && f.status === "Active")
                        .map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.fullName} ({f.relationship})
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Medical Service / Treatment *</label>
                  <input
                    type="text"
                    value={reimbService}
                    onChange={(e) => setReimbService(e.target.value)}
                    required
                    className="w-full px-3 py-2 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Hospital / Clinic *</label>
                  <input
                    type="text"
                    value={reimbFacility}
                    onChange={(e) => setReimbFacility(e.target.value)}
                    required
                    className="w-full px-3 py-2 border rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Expense Date *</label>
                  <input
                    type="date"
                    value={reimbDate}
                    onChange={(e) => setReimbDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Invoice / Receipt # *</label>
                  <input
                    type="text"
                    value={reimbInvoice}
                    onChange={(e) => setReimbInvoice(e.target.value)}
                    required
                    className="w-full px-3 py-2 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Amount (ETB) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={reimbAmount}
                    onChange={(e) => setReimbAmount(e.target.value)}
                    required
                    className="w-full px-3 py-2 border rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Supporting Receipt Upload (Optional)</label>
                <input
                  type="file"
                  accept=".pdf,image/*"
                  disabled={reimbUploading}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const check = validateDocumentUpload(file, { maxSizeMB: 10 });
                    if (!check.valid) {
                      showToastError(check.error || "Invalid receipt file.");
                      return;
                    }
                    setReimbUploading(true);
                    try {
                      const cleanId = myEmployee.employeeId.replace(/[^a-zA-Z0-9_\-]/g, "_");
                      const uploaded = await uploadFileToStorage(`medical_receipts/${cleanId}`, file);
                      setReimbReceiptUrl(uploaded.url);
                      showToastSuccess("Receipt uploaded.");
                    } catch (err: any) {
                      showToastError(err?.message || "Could not upload receipt.");
                    } finally {
                      setReimbUploading(false);
                    }
                  }}
                  className="text-xs"
                />
                {reimbReceiptUrl && (
                  <p className="text-[11px] text-emerald-700 font-semibold mt-1">Receipt attached successfully.</p>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Additional Remarks</label>
                <textarea
                  rows={2}
                  value={reimbNotes}
                  onChange={(e) => setReimbNotes(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={reimbSubmitting || reimbUploading}
                className="px-4 py-2 bg-primary-custom hover:opacity-95 text-white rounded-lg font-bold inline-flex items-center gap-1.5"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{reimbSubmitting ? "Submitting..." : "Submit Reimbursement Request"}</span>
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 shadow-2xs">
            <h3 className="text-sm font-extrabold text-slate-800">My Medical Reimbursement Requests</h3>
            {hrRequests.filter(
              (r) => r.requestType === "medical_reimbursement" && r.employeeId === myEmployee.employeeId
            ).length === 0 ? (
              <p className="text-xs text-slate-400">No medical reimbursement requests submitted yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {hrRequests
                  .filter((r) => r.requestType === "medical_reimbursement" && r.employeeId === myEmployee.employeeId)
                  .map((r) => (
                    <div key={r.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-bold text-slate-800">{r.subject}</p>
                        <p className="text-[11px] text-slate-500">Submitted: {r.submittedDate}</p>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold self-start sm:self-center ${
                          r.status === "Approved"
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : r.status === "Rejected"
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : "bg-amber-50 text-amber-700 border border-amber-200"
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                  ))}
              </div>
            )}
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
