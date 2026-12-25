// Accepts either a bare OAuth token or a Yandex page address containing
// #access_token=... (for example from the old Yandex Music sign-in link).
export function parseManualToken(input) {
  let value = String(input ?? '').trim().replace(/^OAuth +/i, '');
  const link = value.match(/(?:^|[#&?])access_token=([^&\s]+)/i);
  if (link) {
    try { value = decodeURIComponent(link[1]); } catch { value = link[1]; }
  }
  return /^[A-Za-z0-9._~+/-]{25,2048}={0,2}$/.test(value) ? value : null;
}
