// Support the port placeholders used by earlier local .env files.
export function serviceUrl(service: 'WORKFORCE' | 'ATTENDANCE') {
  const port =
    process.env[`${service}_PORT`] ??
    (service === 'WORKFORCE' ? '3001' : '3002');
  const configured =
    process.env[`${service}_URL`] ?? process.env[`${service}_SERVICE_URL`];
  return (
    configured?.replace('$' + `{${service}_PORT}`, port) ??
    `${service === 'ATTENDANCE' ? 'https' : 'http'}://127.0.0.1:${port}`
  );
}
