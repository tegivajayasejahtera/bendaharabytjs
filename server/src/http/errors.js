// @ts-check
/** Default Indonesian user-facing messages per error code (SPEC §5.1). */
export const MESSAGES = {
  forbidden: "Akses hanya lewat portal.",
  not_member: "Akun ini belum terdaftar di Bendahara.",
  read_only: "Akun ini hanya bisa melihat.",
  bad_request: "Permintaan tidak valid.",
  validation: "Data tidak valid.",
  not_found: "Data tidak ditemukan.",
  conflict: "Data sudah diubah di perangkat lain.",
  too_large: "Berkas terlalu besar (maks. 300 KB).",
  unsupported_type: "Format harus JPEG, PNG, atau WebP.",
  too_many: "Maksimal 3 foto struk per transaksi.",
  tx_missing: "Transaksi belum disinkronkan.",
  resync_required: "Perlu sinkron ulang penuh.",
  rate_limited: "Coba lagi sebentar lagi.",
  method_not_allowed: "Metode tidak didukung.",
  unsupported_media: "Content-Type harus application/json.",
  gone: "Data sudah dihapus permanen.",
  internal: "Terjadi kesalahan di server.",
};

export class ApiError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code snake_case code
   * @param {string} [message] user-facing Indonesian text (defaults per code)
   * @param {Record<string, unknown>} [details]
   */
  constructor(status, code, message, details) {
    super(message || /** @type {Record<string,string>} */ (MESSAGES)[code] || code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * @param {string} message
 * @param {string} [field]
 */
export const badRequest = (message, field) =>
  new ApiError(400, "bad_request", message || MESSAGES.bad_request, field ? { field } : undefined);
