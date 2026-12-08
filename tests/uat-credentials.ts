function required(value: string | undefined, key: string): string {
  if (!value) throw new Error(`Konfigurasi UAT belum tersedia: ${key}`)
  return value
}

export const uat = {
  get adminUsername() { return process.env.TEST_ADMIN_USERNAME || process.env.E2E_USERNAME || 'admin' },
  get adminPassword() { return required(process.env.TEST_ADMIN_PASSWORD || process.env.E2E_PASSWORD, 'E2E_PASSWORD') },
  get staffUsername() { return process.env.E2E_STAFF_USERNAME || 'staff' },
  get staffPassword() { return required(process.env.E2E_STAFF_PASSWORD, 'E2E_STAFF_PASSWORD') },
  get paymentToken() { return required(process.env.E2E_PAYMENT_TOKEN, 'E2E_PAYMENT_TOKEN') },
}
