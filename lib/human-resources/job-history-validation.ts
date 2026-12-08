const MAX_SALARY = 99_999_999.99;

export type JobHistoryInput = {
  jobcode: string;
  deptcode: string;
  effdate: string;
  salary: number;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasOnlyFields(
  value: Record<string, unknown>,
  allowed: string[],
  required: string[],
): boolean {
  const keys = Object.keys(value);
  return keys.every((key) => allowed.includes(key)) &&
    required.every((key) => Object.hasOwn(value, key));
}

export function parseEmployeeNumber(value: string): string | null {
  const empno = value.trim();
  if (!empno || Array.from(empno).length > 5 || empno.includes("\0")) {
    return null;
  }
  return empno;
}

export function parseJobCode(value: string): string | null {
  const jobcode = value.trim();
  if (!jobcode || Array.from(jobcode).length > 4 || jobcode.includes("\0")) {
    return null;
  }
  return jobcode;
}

export function isValidEffectiveDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12) return false;

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysPerMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return day >= 1 && day <= daysPerMonth[month - 1];
}

function parseSalary(value: unknown): number | null {
  const salaryText = typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : typeof value === "string"
      ? value.trim()
      : "";
  if (!/^\d+(?:\.\d{1,2})?$/.test(salaryText)) return null;

  const salary = Number(salaryText);
  if (!Number.isFinite(salary) || salary > MAX_SALARY) return null;
  return salary;
}

export function parseJobHistoryInput(
  value: Record<string, unknown>,
): JobHistoryInput | null {
  if (
    typeof value.jobcode !== "string" ||
    typeof value.deptcode !== "string" ||
    !isValidEffectiveDate(value.effdate)
  ) {
    return null;
  }

  const jobcode = parseJobCode(value.jobcode);
  const deptcode = value.deptcode.trim();
  const salary = parseSalary(value.salary);
  if (
    !jobcode ||
    !deptcode ||
    Array.from(deptcode).length > 3 ||
    deptcode.includes("\0") ||
    salary === null
  ) {
    return null;
  }

  return { jobcode, deptcode, effdate: value.effdate, salary };
}
