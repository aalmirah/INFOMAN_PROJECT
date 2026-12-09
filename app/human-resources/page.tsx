import ModulePage from "@/components/dashboard/module-page";
import DepartmentManagement from "@/components/human-resources/department-management";
import {
  authorizeActor,
  getGrantedRights,
  hasGrantedRight,
} from "@/lib/auth/rights-authorization";
import type { JobHistoryUiPermissions } from "@/lib/human-resources/job-history-ui";

export const dynamic = "force-dynamic";

const NO_JOB_HISTORY_PERMISSIONS: JobHistoryUiPermissions = {
  canView: false,
  canAdd: false,
  canEdit: false,
  canDelete: false,
  showAdminColumns: false,
};

export default async function HumanResourcesPage() {
  const authorization = await authorizeActor();
  const grantedRights = authorization.allowed
    ? await getGrantedRights(authorization.actor)
    : null;
  const jobHistoryPermissions: JobHistoryUiPermissions =
    authorization.allowed && grantedRights?.allowed
      ? {
        canView: hasGrantedRight(grantedRights.rights, "hr.job_history_view"),
        canAdd: hasGrantedRight(grantedRights.rights, "hr.job_history_add"),
        canEdit: hasGrantedRight(grantedRights.rights, "hr.job_history_edit"),
        canDelete: hasGrantedRight(grantedRights.rights, "hr.job_history_delete"),
        showAdminColumns: authorization.actor.role !== "user",
      }
      : {
        ...NO_JOB_HISTORY_PERMISSIONS,
        showAdminColumns: authorization.allowed &&
          authorization.actor.role !== "user",
      };

  return (
    <ModulePage code="HR" showRole title="Human Resources">
      <DepartmentManagement jobHistoryPermissions={jobHistoryPermissions} />
    </ModulePage>
  );
}
