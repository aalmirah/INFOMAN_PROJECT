export const RIGHTS_MODULE_CODES = [
  "CUSTOMER",
  "PRODUCT",
  "HR",
  "SALES",
  "REPORTS",
] as const;

export type RightsModuleCode = (typeof RIGHTS_MODULE_CODES)[number];

export const MODULE_ACCESS_CODES: Record<RightsModuleCode, readonly string[]> = {
  CUSTOMER: ["CUSTOMER_ACCESS", "customers.view", "customers.access"],
  PRODUCT: ["PRODUCT_ACCESS", "products.access"],
  HR: ["HR_ACCESS", "hr.access"],
  SALES: ["SALES_ACCESS", "sales.access"],
  REPORTS: ["REPORTS_ACCESS", "reports.access"],
};

export const RIGHTS_ACTION_COUNTS: Record<RightsModuleCode, number | readonly number[]> = {
  CUSTOMER: [2, 3],
  PRODUCT: 6,
  HR: 13,
  SALES: 7,
  REPORTS: 7,
};

export type RightsModule = {
  code: RightsModuleCode;
  name: string;
  access: { id: number; label: string };
  rights: { id: number; label: string }[];
};

export type RightsResponse = {
  modules: RightsModule[];
  selected: number[];
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isRightId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isIdList(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every(isRightId) &&
    new Set(value).size === value.length
  );
}

export function isRightsModuleCode(value: unknown): value is RightsModuleCode {
  return typeof value === "string" &&
    RIGHTS_MODULE_CODES.some((code) => code === value);
}

export function isModuleAccessRight(
  moduleCode: RightsModuleCode,
  rightCode: string,
  action?: string,
): boolean {
  return MODULE_ACCESS_CODES[moduleCode].includes(rightCode) &&
    (action === undefined || action === "ACCESS" ||
      (moduleCode === "CUSTOMER" && rightCode === "customers.view" && action === "VIEW"));
}

export function hasAccessForSelectedActions(
  modules: RightsModule[],
  selected: number[],
): boolean {
  const selectedIds = new Set(selected);
  return modules.every((module) =>
    selectedIds.has(module.access.id) ||
    module.rights.every((right) => !selectedIds.has(right.id)),
  );
}

export function removeActionsWithoutModuleAccess(
  modules: RightsModule[],
  selected: number[],
): number[] {
  const selectedIds = new Set(selected);
  const actionAccessIds = new Map<number, number>();
  for (const rightsModule of modules) {
    for (const right of rightsModule.rights) {
      actionAccessIds.set(right.id, rightsModule.access.id);
    }
  }
  return selected.filter((id) => {
    const accessId = actionAccessIds.get(id);
    return accessId === undefined || selectedIds.has(accessId);
  });
}

export function hasExpectedRightsCounts(modules: RightsModule[]): boolean {
  return modules.length === RIGHTS_MODULE_CODES.length &&
    new Set(modules.map((module) => module.code)).size === RIGHTS_MODULE_CODES.length &&
    modules.every((module) => {
      const expected = RIGHTS_ACTION_COUNTS[module.code];
      return isRightId(module.access.id) &&
        typeof module.access.label === "string" &&
        module.access.label.trim().length > 0 &&
        (Array.isArray(expected)
          ? expected.includes(module.rights.length)
          : module.rights.length === expected);
    });
}

function isRightsModule(value: unknown): value is RightsModule {
  return isRecord(value) &&
    isRightsModuleCode(value.code) &&
    typeof value.name === "string" &&
    isRecord(value.access) &&
    isRightId(value.access.id) &&
    typeof value.access.label === "string" &&
    value.access.label.trim().length > 0 &&
    Array.isArray(value.rights) &&
    value.rights.every((right: unknown) =>
      isRecord(right) && isRightId(right.id) &&
      typeof right.label === "string" && right.label.trim().length > 0,
    );
}

export function isRightsResponse(value: unknown): value is RightsResponse {
  if (!isRecord(value) || !Array.isArray(value.modules) ||
      !isIdList(value.selected)) {
    return false;
  }
  if (!value.modules.every(isRightsModule) || !hasExpectedRightsCounts(value.modules)) {
    return false;
  }
  const ids = value.modules.flatMap((module) => [
    module.access.id,
    ...module.rights.map((right) => right.id),
  ]);
  return new Set(ids).size === ids.length &&
    value.selected.every((id) => ids.includes(id));
}
