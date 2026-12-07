"use client";

import { useEffect, useRef, useState } from "react";
import {
  hasAccessForSelectedActions,
  isRecord,
  isRightsResponse,
  removeActionsWithoutModuleAccess,
  type RightsResponse,
} from "@/lib/user-management/rights";

type Props = {
  userId: string;
  userName: string;
  userEmail: string;
  onClose: () => void;
  onSaved: () => void;
};

function message(value: unknown, fallback: string): string {
  if (typeof value === "object" && value !== null &&
      "error" in value && typeof value.error === "string") return value.error;
  return fallback;
}

export default function RightsDialog({ userId, userName, userEmail, onClose, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rights, setRights] = useState<RightsResponse | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const hasChanges = rights !== null &&
    (selected.length !== rights.selected.length ||
      selected.some((id) => !rights.selected.includes(id)));

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/user-management/${userId}/rights`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data: unknown = await response.json();
        if (!response.ok) throw new Error(message(data, "Could not load rights."));
        if (!isRightsResponse(data)) throw new Error("The server returned an invalid rights catalogue.");
        setRights(data);
        setSelected(removeActionsWithoutModuleAccess(data.modules, data.selected));
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(loadError instanceof Error ? loadError.message : "Could not load rights.");
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [userId]);

  function close() {
    dialog.current?.close();
    onClose();
  }

  function setModuleAccess(
    accessId: number,
    actionIds: number[],
    checked: boolean,
  ) {
    setSelected((current) => checked
      ? [...new Set([...current, accessId])]
      : current.filter((id) => id !== accessId && !actionIds.includes(id)));
  }

  function setModuleRights(module: RightsResponse["modules"][number], checked: boolean) {
    const actionIds = module.rights.map((right) => right.id);
    setSelected((current) => {
      if (checked && !current.includes(module.access.id)) return current;
      return checked
        ? [...new Set([...current, ...actionIds])]
        : current.filter((id) => !actionIds.includes(id));
    });
  }

  function setAction(
    module: RightsResponse["modules"][number],
    rightId: number,
    checked: boolean,
  ) {
    setSelected((current) => {
      if (!current.includes(module.access.id)) return current;
      return checked
        ? [...new Set([...current, rightId])]
        : current.filter((id) => id !== rightId);
    });
  }

  async function save() {
    if (!rights || saving) return;
    if (!hasAccessForSelectedActions(rights.modules, selected)) {
      setError("Module Access is required for selected action permissions.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/user-management/${userId}/rights`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          catalogue: rights.modules.flatMap((module) => [
            module.access.id,
            ...module.rights.map((right) => right.id),
          ]),
          expected: rights.selected,
          selected,
        }),
      });
      const data: unknown = await response.json();
      if (!response.ok) throw new Error(message(data, "Could not save rights."));
      if (!isRecord(data) || typeof data.changed !== "number" ||
          !Number.isSafeInteger(data.changed) || data.changed < 0) {
        throw new Error("Could not verify the rights save.");
      }
      onSaved();
      close();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save rights.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      aria-describedby="um-rights-email"
      aria-labelledby="um-rights-title"
      className="um-rights-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) close();
      }}
      ref={dialog}
    >
      <header className="um-rights-header">
        <div>
          <h2 id="um-rights-title">Rights — {userName}</h2>
          <p id="um-rights-email">{userEmail}</p>
        </div>
        <button aria-label="Close rights dialog" disabled={saving} onClick={close} type="button">×</button>
      </header>
      <div className="um-rights-content">
        {!rights && !error && <p role="status">Loading rights...</p>}
        {error && <p className="um-error" role="alert">{error}</p>}
        {hasChanges && <p role="status">You have unsaved changes.</p>}
        {rights?.modules.map((module) => {
          const actionIds = module.rights.map((right) => right.id);
          const moduleAccessGranted = selected.includes(module.access.id);
          const disabled = saving;
          return (
            <section className="um-rights-module" key={module.code}>
              <div className="um-rights-module-header">
                <label>
                  <input
                    checked={moduleAccessGranted}
                    disabled={disabled}
                    onChange={(event) =>
                      setModuleAccess(module.access.id, actionIds, event.target.checked)
                    }
                    type="checkbox"
                  />
                  <strong>{module.name}</strong> Module Access
                </label>
                <div>
                  <button aria-label={`Select all ${module.name} rights`}
                    disabled={disabled || !moduleAccessGranted}
                    onClick={() => setModuleRights(module, true)} type="button">All</button>
                  <button aria-label={`Clear all ${module.name} rights`} disabled={disabled}
                    onClick={() => setModuleRights(module, false)} type="button">None</button>
                </div>
              </div>
              <div className="um-rights-options">
                {module.rights.map((right) => (
                  <label key={right.id}>
                    <input
                      checked={selected.includes(right.id)}
                      disabled={disabled || !moduleAccessGranted}
                      onChange={(event) =>
                        setAction(module, right.id, event.target.checked)
                      }
                      type="checkbox"
                    />
                    {right.label}
                  </label>
                ))}
              </div>
            </section>
          );
        })}
      </div>
      <footer className="um-rights-footer">
        {rights && (
          <button className="button button-primary" disabled={saving || !hasChanges} onClick={() => void save()} type="button">
            {saving ? "Saving..." : "Save Rights"}
          </button>
        )}
        <button className="button button-secondary" disabled={saving} onClick={close} type="button">
          Cancel
        </button>
      </footer>
    </dialog>
  );
}
