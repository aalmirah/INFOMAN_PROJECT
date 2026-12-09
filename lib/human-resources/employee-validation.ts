export type EmployeeFormValues = {
  empno: string;
  lastname: string;
  firstname: string;
  gender: string;
  birthdate: string;
  hiredate: string;
  sepdate: string;
};

export function parseEmployeeFields(
  value: Record<string, unknown>,
  empno: unknown,
): EmployeeFormValues | null {
  if (
    typeof empno !== "string" ||
    typeof value.lastname !== "string" ||
    typeof value.firstname !== "string" ||
    typeof value.gender !== "string" ||
    typeof value.birthdate !== "string" ||
    typeof value.hiredate !== "string" ||
    (value.sepdate !== undefined &&
      value.sepdate !== null &&
      typeof value.sepdate !== "string")
  ) {
    return null;
  }

  const fields = {
    empno: empno.trim(),
    lastname: value.lastname.trim(),
    firstname: value.firstname.trim(),
    gender: value.gender.trim(),
    birthdate: value.birthdate.trim(),
    hiredate: value.hiredate.trim(),
    sepdate: typeof value.sepdate === "string" ? value.sepdate.trim() : "",
  };
  return Object.values(fields).some((field) => field.includes("\0"))
    ? null
    : fields;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function isValidSeparationDateFormat(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && isCalendarDate(value));
}

export function validateEmployeeSeparationDateFormat(
  value: unknown,
): string | null {
  return isValidSeparationDateFormat(value)
    ? null
    : "Enter a valid Separation Date.";
}

export function validateEmployeeSeparationDate(
  value: unknown,
  hiredate?: string | null,
): string | null {
  if (!isValidSeparationDateFormat(value)) {
    return "Enter a valid Separation Date.";
  }
  if (value === null) return null;
  if (typeof hiredate !== "string" || !isCalendarDate(hiredate)) {
    return "Enter a valid Hire Date.";
  }
  if (value < hiredate) {
    return "Separation Date cannot be earlier than Hire Date.";
  }
  return null;
}

export function validateEmployeeForm(
  value: EmployeeFormValues,
): string | null {
  if (!value.empno.trim() || Array.from(value.empno.trim()).length > 5) {
    return "Employee No. is required and must be at most 5 characters.";
  }
  if (!value.firstname.trim() || Array.from(value.firstname.trim()).length > 15) {
    return "First Name is required and must be at most 15 characters.";
  }
  if (!value.lastname.trim() || Array.from(value.lastname.trim()).length > 15) {
    return "Last Name is required and must be at most 15 characters.";
  }
  if (value.gender !== "M" && value.gender !== "F") {
    return "Select a valid gender.";
  }
  if (!isCalendarDate(value.birthdate)) {
    return "Enter a valid Birth Date.";
  }
  if (!isCalendarDate(value.hiredate)) {
    return "Enter a valid Hire Date.";
  }
  if (value.birthdate >= value.hiredate) {
    return "Birth Date must be earlier than Hire Date.";
  }
  if (value.sepdate && !isCalendarDate(value.sepdate)) {
    return "Enter a valid Separation Date.";
  }
  if (value.sepdate && value.sepdate < value.hiredate) {
    return "Separation Date cannot be earlier than Hire Date.";
  }
  return null;
}
