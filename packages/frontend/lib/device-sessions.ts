import apiClient from "./api";
import type { DeviceSession } from "./device-sessions-text";

export type { DeviceSession } from "./device-sessions-text";
export { deviceKind, deviceName, lastUsedText, sortSessions } from "./device-sessions-text";

/**
 * «Tus dispositivos» (Ajustes > Seguridad) and the team screen's «Cerrar
 * sesión en sus dispositivos»: where a panel account is signed in, and
 * signing a device out. Backend: auth/sessions/device-sessions.controller.ts.
 * The texts are in device-sessions-text.ts (pure, tested in installed-app.spec.ts).
 */
export function listMySessions(): Promise<DeviceSession[]> {
  return apiClient.request("/auth/sessions");
}

export function endMySession(id: string): Promise<{ ended: true; current: boolean }> {
  return apiClient.request(`/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function listMemberSessions(professionalId: string): Promise<DeviceSession[]> {
  return apiClient.request(`/admin/professionals/${encodeURIComponent(professionalId)}/sessions`);
}

export function endMemberSessions(professionalId: string): Promise<{ ended: number }> {
  return apiClient.request(`/admin/professionals/${encodeURIComponent(professionalId)}/sessions`, {
    method: "DELETE",
  });
}
