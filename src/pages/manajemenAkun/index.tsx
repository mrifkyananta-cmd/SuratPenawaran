import { useEffect, useState, useCallback } from 'react'
import { Plus, Search, Pencil, Trash2, Shield, User, Eye, EyeOff, X, RefreshCw } from 'lucide-react'
import { getAuthSession, billingRequest } from '@/utils/billingApi'
import { showConfirm, showError, showSuccess, showLoading, closeNotification } from '@/utils/notifications'
import { useNavigate } from 'react-router-dom'

type UserAccount = {
  id: string
  fullName: string
  username: string
  role: AccountRole
  status: 'ACTIVE' | 'INACTIVE'
  createdAt: string
  updatedAt: string
}

type AccountRole = 'ADMIN' | 'STAFF' | 'FINANCE' | 'HR' | 'USER'

type FormMode = 'create' | 'edit' | null

const INITIAL_FORM = {
  fullName: '',
  username: '',
  role: 'USER' as AccountRole,
  status: 'ACTIVE' as 'ACTIVE' | 'INACTIVE',
  password: '',
  confirmPassword: '',
}

export default function ManajemenAkunPage() {
  const navigate = useNavigate()
  const sessionRole = getAuthSession()?.user.role

  // --- Access guard ---
  useEffect(() => {
    if (sessionRole && sessionRole !== 'ADMIN') {
      navigate('/', { replace: true })
    }
  }, [sessionRole, navigate])

  const [users, setUsers] = useState<UserAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [formMode, setFormMode] = useState<FormMode>(null)
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null)
  const [form, setForm] = useState({ ...INITIAL_FORM })
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  const fetchUsers = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (search.trim()) params.set('search', search.trim())
      if (roleFilter) params.set('role', roleFilter)
      const data = await billingRequest<UserAccount[]>(`/users?${params.toString()}`)
      setUsers(data)
    } catch (err) {
      await showError('Gagal memuat data', err instanceof Error ? err.message : 'Terjadi kesalahan saat mengambil daftar akun.')
    } finally {
      setLoading(false)
    }
  }, [search, roleFilter])

  useEffect(() => {
    if (sessionRole === 'ADMIN') {
      void fetchUsers()
    }
  }, [fetchUsers, sessionRole])

  // --- Modal open/close ---
  const openCreate = () => {
    setFormMode('create')
    setEditingUser(null)
    setForm({ ...INITIAL_FORM })
    setFormErrors({})
    setShowPassword(false)
    setShowConfirmPassword(false)
  }

  const openEdit = (user: UserAccount) => {
    setFormMode('edit')
    setEditingUser(user)
    setForm({
      fullName: user.fullName,
      username: user.username,
      role: user.role,
      status: user.status,
      password: '',
      confirmPassword: '',
    })
    setFormErrors({})
    setShowPassword(false)
    setShowConfirmPassword(false)
  }

  const closeModal = () => {
    setFormMode(null)
    setEditingUser(null)
    setForm({ ...INITIAL_FORM })
    setFormErrors({})
  }

  // --- Validation ---
  const validateForm = (): boolean => {
    const errors: Record<string, string> = {}
    if (!form.fullName.trim()) errors.fullName = 'Nama lengkap wajib diisi.'
    if (!form.username.trim()) errors.username = 'Username wajib diisi.'
    else if (!/^[a-z0-9_.-]{3,50}$/i.test(form.username.trim())) {
      errors.username = 'Username hanya boleh berisi huruf, angka, titik, strip, dan underscore (3–50 karakter).'
    }
    if (!form.role) errors.role = 'Role wajib dipilih.'

    if (formMode === 'create') {
      if (!form.password) errors.password = 'Password wajib diisi.'
      else {
        if (form.password.length < 8) errors.password = 'Password minimal 8 karakter.'
        else if (!/[A-Z]/.test(form.password)) errors.password = 'Password harus mengandung huruf kapital.'
        else if (!/[a-z]/.test(form.password)) errors.password = 'Password harus mengandung huruf kecil.'
        else if (!/[0-9]/.test(form.password)) errors.password = 'Password harus mengandung angka.'
      }
      if (!form.confirmPassword) errors.confirmPassword = 'Konfirmasi password wajib diisi.'
      else if (form.password !== form.confirmPassword) errors.confirmPassword = 'Password dan konfirmasi tidak sama.'
    } else if (formMode === 'edit' && form.password) {
      if (form.password.length < 8) errors.password = 'Password minimal 8 karakter.'
      else if (!/[A-Z]/.test(form.password)) errors.password = 'Password harus mengandung huruf kapital.'
      else if (!/[a-z]/.test(form.password)) errors.password = 'Password harus mengandung huruf kecil.'
      else if (!/[0-9]/.test(form.password)) errors.password = 'Password harus mengandung angka.'
      if (form.password !== form.confirmPassword) errors.confirmPassword = 'Password dan konfirmasi tidak sama.'
    }

    setFormErrors(errors)
    return Object.keys(errors).length === 0
  }

  // --- Submit ---
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!validateForm()) return
    setSubmitting(true)
    showLoading(formMode === 'create' ? 'Membuat akun...' : 'Menyimpan perubahan...')
    try {
      if (formMode === 'create') {
        await billingRequest('/users', {
          method: 'POST',
          body: JSON.stringify({
            fullName: form.fullName.trim(),
            username: form.username.trim().toLowerCase(),
            role: form.role,
            password: form.password,
            confirmPassword: form.confirmPassword,
          }),
        })
        closeNotification()
        await showSuccess('Akun berhasil dibuat', `Akun "${form.username}" telah ditambahkan.`)
      } else if (editingUser) {
        const payload: Record<string, string> = {
          fullName: form.fullName.trim(),
          username: form.username.trim().toLowerCase(),
          role: form.role,
          status: form.status,
        }
        if (form.password) {
          payload.password = form.password
          payload.confirmPassword = form.confirmPassword
        }
        await billingRequest(`/users/${editingUser.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        closeNotification()
        await showSuccess('Akun berhasil diperbarui', `Akun "${form.username}" telah diperbarui.`)
      }
      closeModal()
      await fetchUsers()
    } catch (err) {
      closeNotification()
      await showError('Gagal menyimpan', err instanceof Error ? err.message : 'Terjadi kesalahan.')
    } finally {
      setSubmitting(false)
    }
  }

  // --- Delete ---
  const handleDelete = async (user: UserAccount) => {
    const confirmed = await showConfirm(
      'Hapus Akun Pengguna?',
      `Akun "${user.fullName}" (${user.username}) akan dihapus secara permanen. Tindakan ini tidak dapat dibatalkan.`,
      'Ya, hapus akun',
    )
    if (!confirmed) return
    showLoading('Menghapus akun...')
    try {
      await billingRequest(`/users/${user.id}`, { method: 'DELETE' })
      closeNotification()
      await showSuccess('Akun dihapus', `Akun "${user.fullName}" telah dihapus.`)
      void fetchUsers()
    } catch (err) {
      closeNotification()
      await showError('Gagal menghapus', err instanceof Error ? err.message : 'Terjadi kesalahan.')
    }
  }

  // --- Helpers ---
  const formatDate = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
    } catch {
      return '-'
    }
  }

  if (sessionRole !== 'ADMIN') return null

  return (
    <div className="space-y-20">
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-12">
        <div>
          <h1 className="text-[2.4rem] font-semibold leading-[1.3] text-[#000000]">Manajemen Akun</h1>
          <p className="mt-4 text-[1.4rem] text-[#64748B]">Kelola akun pengguna yang dapat mengakses aplikasi LETRIFKY.</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex min-h-[4rem] items-center gap-8 rounded-xl border border-[#0000FF] bg-[#0000FF] px-16 py-10 text-[1.4rem] font-semibold text-[#FFFFFF] transition-colors hover:bg-[#0000CC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"
        >
          <Plus size={16} aria-hidden />
          Tambah Akun
        </button>
      </div>

      {/* Filters & Refresh */}
      <div className="flex flex-wrap items-center gap-10">
        <div className="relative min-w-[22rem] flex-1">
          <Search size={15} className="absolute left-12 top-1/2 -translate-y-1/2 text-[#94A3B8]" aria-hidden />
          <input
            type="search"
            placeholder="Cari nama atau username..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-10 pl-36 pr-12 text-[1.4rem] text-[#000000] placeholder-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#0000FF]"
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-14 py-10 text-[1.4rem] text-[#000000] focus:outline-none focus:ring-2 focus:ring-[#0000FF]"
        >
          <option value="">Semua Role</option>
          <option value="ADMIN">Admin</option>
          <option value="STAFF">Staff</option>
          <option value="FINANCE">Finance</option>
          <option value="HR">HR</option>
          <option value="USER">User</option>
        </select>
        <button
          type="button"
          onClick={() => void fetchUsers()}
          title="Segarkan data akun"
          className="inline-flex min-h-[4rem] items-center gap-6 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-8 text-[1.35rem] font-semibold text-[#0000FF] transition-colors hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          <span>Segarkan</span>
        </button>
        <span className="ml-auto text-[1.35rem] font-medium text-[#64748B]">
          {users.length} akun terdaftar
        </span>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#FFFFFF]">
        {loading ? (
          <div className="flex items-center justify-center py-40 text-[1.4rem] text-[#64748B]">Memuat data...</div>
        ) : users.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-8 py-40 text-[#64748B]">
            <User size={36} className="opacity-30" />
            <p className="text-[1.4rem]">Belum ada akun pengguna.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[1.35rem]">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
                  <th className="px-16 py-12 font-semibold text-[#64748B]">No.</th>
                  <th className="px-16 py-12 font-semibold text-[#64748B]">Nama Pengguna</th>
                  <th className="px-16 py-12 font-semibold text-[#64748B]">Username</th>
                  <th className="px-16 py-12 font-semibold text-[#64748B]">Role</th>
                  <th className="px-16 py-12 font-semibold text-[#64748B]">Tanggal Dibuat</th>
                  <th className="px-16 py-12 font-semibold text-[#64748B]">Status</th>
                  <th className="px-16 py-12 font-semibold text-[#64748B]">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {users.map((user, index) => (
                  <tr key={user.id} className="transition-colors hover:bg-[#F8FAFC]">
                    <td className="px-16 py-12 text-[#64748B]">{index + 1}</td>
                    <td className="px-16 py-12">
                      <div className="flex items-center gap-8">
                        <span className="flex h-[3.2rem] w-[3.2rem] shrink-0 items-center justify-center rounded-full bg-[#EEF2FF] text-[#0000FF]">
                          {user.role === 'ADMIN' ? <Shield size={14} /> : <User size={14} />}
                        </span>
                        <span className="font-medium text-[#000000]">{user.fullName}</span>
                      </div>
                    </td>
                    <td className="px-16 py-12 font-mono text-[#000000]">{user.username}</td>
                    <td className="px-16 py-12">
                      <span
                        className={`inline-flex items-center gap-4 rounded-full px-10 py-4 text-[1.2rem] font-semibold ${
                          user.role === 'ADMIN'
                            ? 'bg-[#EEF2FF] text-[#0000FF]'
                            : 'bg-[#F1F5F9] text-[#475569]'
                        }`}
                      >
                        {user.role === 'ADMIN' ? <Shield size={11} /> : <User size={11} />}
                        {user.role}
                      </span>
                    </td>
                    <td className="px-16 py-12 text-[#64748B]">{formatDate(user.createdAt)}</td>
                    <td className="px-16 py-12">
                      <span
                        className={`inline-flex items-center rounded-full px-10 py-4 text-[1.2rem] font-semibold ${
                          user.status === 'ACTIVE'
                            ? 'bg-[#DCFCE7] text-[#166534]'
                            : 'bg-[#FEE2E2] text-[#991B1B]'
                        }`}
                      >
                        {user.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="px-16 py-12">
                      <div className="flex items-center gap-6">
                        <button
                          type="button"
                          onClick={() => openEdit(user)}
                          title="Edit akun"
                          aria-label={`Edit akun ${user.username}`}
                          className="inline-flex h-[3.2rem] w-[3.2rem] items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-[#000000] transition-colors hover:border-[#0000FF] hover:text-[#0000FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(user)}
                          title="Hapus akun"
                          aria-label={`Hapus akun ${user.username}`}
                          className="inline-flex h-[3.2rem] w-[3.2rem] items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-[#000000] transition-colors hover:border-[#EF4444] hover:text-[#EF4444] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF4444]"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal */}
      {formMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-16"
          role="dialog"
          aria-modal="true"
          aria-label={formMode === 'create' ? 'Form tambah akun' : 'Form edit akun'}
        >
          <div className="flex max-h-[calc(100dvh-3.2rem)] w-full max-w-[52rem] flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-xl">
            {/* Modal header */}
            <div className="flex items-center justify-between border-b border-[#E2E8F0] px-24 py-16">
              <h2 className="text-[1.8rem] font-semibold text-[#000000]">
                {formMode === 'create' ? 'Tambah Akun Baru' : 'Edit Akun Pengguna'}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Tutup form"
                className="inline-flex h-[3.2rem] w-[3.2rem] items-center justify-center rounded-lg text-[#64748B] transition-colors hover:bg-[#F1F5F9] hover:text-[#000000] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal body */}
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-16 overflow-y-auto p-24">
              {/* Full name */}
              <div>
                <label className="mb-6 block text-[1.4rem] font-medium text-[#000000]">
                  Nama Lengkap <span className="text-[#EF4444]">*</span>
                </label>
                <input
                  type="text"
                  value={form.fullName}
                  onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                  placeholder="Masukkan nama lengkap"
                  maxLength={100}
                  className={`w-full rounded-xl border px-14 py-10 text-[1.4rem] text-[#000000] placeholder-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#0000FF] ${
                    formErrors.fullName ? 'border-[#EF4444]' : 'border-[#E2E8F0]'
                  } bg-[#F8FAFC]`}
                />
                {formErrors.fullName && (
                  <p className="mt-6 text-[1.25rem] text-[#EF4444]">{formErrors.fullName}</p>
                )}
              </div>

              {/* Username */}
              <div>
                <label className="mb-6 block text-[1.4rem] font-medium text-[#000000]">
                  Username <span className="text-[#EF4444]">*</span>
                </label>
                <input
                  type="text"
                  value={form.username}
                  onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                  placeholder="Masukkan username (3–50 karakter)"
                  maxLength={50}
                  autoComplete="username"
                  className={`w-full rounded-xl border px-14 py-10 font-mono text-[1.4rem] text-[#000000] placeholder-[#94A3B8] placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-[#0000FF] ${
                    formErrors.username ? 'border-[#EF4444]' : 'border-[#E2E8F0]'
                  } bg-[#F8FAFC]`}
                />
                {formErrors.username && (
                  <p className="mt-6 text-[1.25rem] text-[#EF4444]">{formErrors.username}</p>
                )}
              </div>

              {/* Role and Status in row */}
              <div className="grid grid-cols-2 gap-12">
                <div>
                  <label className="mb-6 block text-[1.4rem] font-medium text-[#000000]">
                    Role <span className="text-[#EF4444]">*</span>
                  </label>
                  <select
                    value={form.role}
                    onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as AccountRole }))}
                    className={`w-full rounded-xl border px-14 py-10 text-[1.4rem] text-[#000000] focus:outline-none focus:ring-2 focus:ring-[#0000FF] ${
                      formErrors.role ? 'border-[#EF4444]' : 'border-[#E2E8F0]'
                    } bg-[#F8FAFC]`}
                  >
                    <option value="ADMIN">Admin</option>
                    <option value="STAFF">Staff Operasional</option>
                    <option value="FINANCE">Finance</option>
                    <option value="HR">HR</option>
                    <option value="USER">User</option>
                  </select>
                  {formErrors.role && (
                    <p className="mt-6 text-[1.25rem] text-[#EF4444]">{formErrors.role}</p>
                  )}
                </div>
                {formMode === 'edit' && (
                  <div>
                    <label className="mb-6 block text-[1.4rem] font-medium text-[#000000]">Status</label>
                    <select
                      value={form.status}
                      onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as 'ACTIVE' | 'INACTIVE' }))}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-14 py-10 text-[1.4rem] text-[#000000] focus:outline-none focus:ring-2 focus:ring-[#0000FF]"
                    >
                      <option value="ACTIVE">Aktif</option>
                      <option value="INACTIVE">Nonaktif</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Divider for password section */}
              <div className="border-t border-[#E2E8F0] pt-4">
                <p className="text-[1.3rem] text-[#64748B]">
                  {formMode === 'create'
                    ? 'Buat password untuk akun baru.'
                    : 'Kosongkan kolom password jika tidak ingin mengubah password.'}
                </p>
              </div>

              {/* Password */}
              <div>
                <label className="mb-6 block text-[1.4rem] font-medium text-[#000000]">
                  Password {formMode === 'create' && <span className="text-[#EF4444]">*</span>}
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={form.password}
                    onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                    placeholder={formMode === 'create' ? 'Minimal 8 karakter' : 'Kosongkan jika tidak diubah'}
                    maxLength={128}
                    autoComplete="new-password"
                    className={`w-full rounded-xl border px-14 py-10 pr-40 text-[1.4rem] text-[#000000] placeholder-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#0000FF] ${
                      formErrors.password ? 'border-[#EF4444]' : 'border-[#E2E8F0]'
                    } bg-[#F8FAFC]`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                    className="absolute right-12 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#64748B]"
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                {formErrors.password && (
                  <p className="mt-6 text-[1.25rem] text-[#EF4444]">{formErrors.password}</p>
                )}
                {!formErrors.password && form.password && (
                  <p className="mt-6 text-[1.25rem] text-[#64748B]">
                    Harus mengandung huruf kapital, huruf kecil, dan angka.
                  </p>
                )}
              </div>

              {/* Confirm password */}
              <div>
                <label className="mb-6 block text-[1.4rem] font-medium text-[#000000]">
                  Konfirmasi Password {formMode === 'create' && <span className="text-[#EF4444]">*</span>}
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={form.confirmPassword}
                    onChange={(e) => setForm((f) => ({ ...f, confirmPassword: e.target.value }))}
                    placeholder="Ulangi password"
                    maxLength={128}
                    autoComplete="new-password"
                    className={`w-full rounded-xl border px-14 py-10 pr-40 text-[1.4rem] text-[#000000] placeholder-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#0000FF] ${
                      formErrors.confirmPassword ? 'border-[#EF4444]' : 'border-[#E2E8F0]'
                    } bg-[#F8FAFC]`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={showConfirmPassword ? 'Sembunyikan konfirmasi password' : 'Tampilkan konfirmasi password'}
                    className="absolute right-12 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#64748B]"
                  >
                    {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                {formErrors.confirmPassword && (
                  <p className="mt-6 text-[1.25rem] text-[#EF4444]">{formErrors.confirmPassword}</p>
                )}
              </div>

              {/* Buttons */}
              <div className="flex justify-end gap-10 border-t border-[#E2E8F0] pt-16">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={submitting}
                  className="inline-flex min-h-[4rem] items-center rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-20 py-10 text-[1.4rem] font-medium text-[#000000] transition-colors hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF] disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[4rem] items-center rounded-xl border border-[#0000FF] bg-[#0000FF] px-20 py-10 text-[1.4rem] font-semibold text-[#FFFFFF] transition-colors hover:bg-[#0000CC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF] disabled:opacity-50"
                >
                  {submitting ? 'Menyimpan...' : formMode === 'create' ? 'Buat Akun' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
