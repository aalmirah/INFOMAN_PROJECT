async function loadCatalogue(): Promise<RightsModule[] | null> {
  const supabase = getSupabaseAdminClient();

  const { data: modules, error: modulesError } = await supabase.from("module")
    .select("module_id, code, name").in("code", [...RIGHTS_MODULE_CODES])
    .eq("status", "Active").order("sort_order");

  if (modulesError) {
    logCatalogueValidation("module_query", { errorCode: modulesError.code });
    return null;
  }

  if (!Array.isArray(modules)) {
    logCatalogueValidation("active_module_rows", { reason: "not_array" });
    return null;
  }

  const validModules = modules.filter(isModuleRow);
  const invalidModules = modules.filter((moduleEntry) => !isModuleRow(moduleEntry));

  if (invalidModules.length > 0) {
    const moduleCodes = modules.map((moduleEntry) =>
      isRecord(moduleEntry) && isRightsModuleCode(moduleEntry.code)
        ? moduleEntry.code
        : "unknown",
    );

    logCatalogueValidation("active_module_rows", {
      invalidRowCount: invalidModules.length,
      moduleCodes,
    });
    return null;
  }

  const moduleCodes = validModules.map((moduleEntry) => moduleEntry.code);
  const missingModuleCodes = RIGHTS_MODULE_CODES.filter((code) => !moduleCodes.includes(code));
  const duplicateModuleCodes = [...new Set(
    moduleCodes.filter((code, index) => moduleCodes.indexOf(code) !== index),
  )];

  if (
    validModules.length !== RIGHTS_MODULE_CODES.length ||
    missingModuleCodes.length > 0 ||
    duplicateModuleCodes.length > 0
  ) {
    logCatalogueValidation("active_module_count_or_codes", {
      expectedCount: RIGHTS_MODULE_CODES.length,
      actualCount: validModules.length,
      missingModuleCodes,
      duplicateModuleCodes,
    });
    return null;
  }

  const { data: rights, error: rightsError } = await supabase.from("rights")
    .select("right_id, module_id, code, action, label")
    .in("module_id", validModules.map((moduleEntry) => moduleEntry.module_id))
    .eq("status", "Active")
    .order("sort_order");

  if (rightsError) {
    logCatalogueValidation("rights_query", {
      errorCode: rightsError.code,
      moduleCodes,
    });
    return null;
  }

  if (!Array.isArray(rights)) {
    logCatalogueValidation("rights_rows", { reason: "not_array", moduleCodes });
    return null;
  }

  const invalidRights = rights.filter((right) => !isRightRow(right));

  if (invalidRights.length > 0) {
    const moduleCodesById = new Map(
      validModules.map((moduleEntry) => [moduleEntry.module_id, moduleEntry.code]),
    );

    const invalidModuleCodes = [...new Set(invalidRights.map((right) => {
      if (isRecord(right) && isRightId(right.module_id)) {
        return moduleCodesById.get(right.module_id) ?? "unknown";
      }
      return "unknown";
    }))];

    logCatalogueValidation("rights_rows", {
      invalidRowCount: invalidRights.length,
      moduleCodes: invalidModuleCodes,
    });
    return null;
  }

  const result: RightsModule[] = [];

  for (const moduleRow of validModules) {
    const moduleRights = rights.filter((right) => right.module_id === moduleRow.module_id);

    const accessRights = moduleRights.filter((right) =>
      isModuleAccessRight(moduleRow.code, right.code, right.action),
    );

    if (accessRights.length !== 1) {
      const candidates = moduleRights
        .filter((right) =>
          MODULE_ACCESS_CODES[moduleRow.code].includes(right.code) ||
          right.action === "ACCESS",
        )
        .map((right) => ({ code: right.code, action: right.action }));

      logCatalogueValidation("module_access_count_code_action", {
        moduleCode: moduleRow.code,
        recognizedAccessCount: accessRights.length,
        candidates,
      });
      return null;
    }

    result.push({
      code: moduleRow.code,
      name: moduleRow.name,
      access: { id: accessRights[0].right_id, label: "Module Access" },
      rights: moduleRights
        .filter((right) => !isModuleAccessRight(moduleRow.code, right.code, right.action))
        .map((right) => ({ id: right.right_id, label: right.label })),
    });

    const expectedActionCount = RIGHTS_ACTION_COUNTS[moduleRow.code];
    const actualActionCount = moduleRights.length - accessRights.length;

    const actionCountValid = Array.isArray(expectedActionCount)
      ? expectedActionCount.includes(actualActionCount)
      : expectedActionCount === actualActionCount;

    if (!actionCountValid) {
      logCatalogueValidation("action_right_count", {
        moduleCode: moduleRow.code,
        expectedCount: expectedActionCount,
        actualCount: actualActionCount,
      });
      return null;
    }
  }

  const allIds = result.flatMap((moduleEntry) => [
    moduleEntry.access.id,
    ...moduleEntry.rights.map((right) => right.id),
  ]);

  if (new Set(allIds).size !== allIds.length) {
    const occurrences = new Map<number, string[]>();

    for (const moduleEntry of result) {
      for (const rightId of [
        moduleEntry.access.id,
        ...moduleEntry.rights.map((right) => right.id),
      ]) {
        occurrences.set(
          rightId,
          [...(occurrences.get(rightId) ?? []), moduleEntry.code],
        );
      }
    }

    const duplicateModuleCodes = [...occurrences.values()]
      .filter((codes) => codes.length > 1)
      .flat();

    logCatalogueValidation("duplicate_right_ids", {
      moduleCodes: [...new Set(duplicateModuleCodes)],
    });
    return null;
  }

  if (!hasExpectedRightsCounts(result)) {
    logCatalogueValidation("action_right_count", {
      moduleCounts: result.map((moduleEntry) => ({
        moduleCode: moduleEntry.code,
        expectedCount: RIGHTS_ACTION_COUNTS[moduleEntry.code],
        actualCount: moduleEntry.rights.length,
      })),
    });
    return null;
  }

  return result;
}