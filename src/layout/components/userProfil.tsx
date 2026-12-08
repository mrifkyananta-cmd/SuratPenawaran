import { useEffect, useState } from 'react'
import { Eye, EyeOff, KeyRound, LogOut, Shield, User, UserCog, UserRound, X } from 'lucide-react'
import {
  billingRequest,
  getAuthSession,
  logoutRequest,
  setAuthSession,
  subscribeAuthSession,
  type AuthSession,
} from '@/utils/billingApi'
import { closeNotification, showConfirm, showError, showLoading, showSuccess } from '@/utils/notifications'

type ProfileData = {
  id: string | null
  fullName: string
  username: string
  role: string
  status: string
  createdAt?: string
}

export default function UserProfile() {
  const [session, setSession] = useState<AuthSession | null>(() => getAuthSession())
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [loadingProfile, setLoadingProfile] = useState(false)
  const [saving, setSaving] = useState(false)

  // Form states
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [role, setRole] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  useEffect(() => {
    return subscribeAuthSession(setSession)
  }, [])

  const handleOpenModal = async () => {
    setIsModalOpen(true)
    setLoadingProfile(true)
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setShowCurrentPassword(false)
    setShowNewPassword(false)
    setShowConfirmPassword(false)

    try {
      const data = await billingRequest<ProfileData>('/auth/profile')
      setFullName(data.fullName || '')
      setUsername(data.username || session?.user.username || '')
      setRole(data.role || session?.user.role || 'USER')
    } catch {
      // Fallback to session values
      setFullName(session?.user.fullName || (session?.user.role === 'ADMIN' ? 'Administrator' : session?.user.username || ''))
      setUsername(session?.user.username || '')
      setRole(session?.user.role || 'USER')
    } finally {
      setLoadingProfile(false)
    }
  }

  const handleCloseModal = () => {
    if (saving) return
    setIsModalOpen(false)
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!fullName.trim()) {
      await showError('Data belum lengkap', 'Nama lengkap wajib diisi.')
      return
    }

    const cleanUsername = username.trim().toLowerCase()
    if (!cleanUsername) {
      await showError('Data belum lengkap', 'Username wajib diisi.')
      return
    }

    if (!/^[a-z0-9_.-]{3,50}$/.test(cleanUsername)) {
      await showError(
        'Format username tidak valid',
        'Username hanya boleh berisi huruf kecil, angka, titik, strip, dan underscore (3–50 karakter).',
      )
      return
    }

    // Password validation if changed
    if (newPassword) {
      if (!currentPassword) {
        await showError('Verifikasi diperlukan', 'Masukkan password saat ini untuk mengubah password.')
        return
      }
      if (newPassword.length < 8 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
        await showError(
          'Password belum memenuhi syarat',
          'Password baru minimal 8 karakter dan harus mengandung kombinasi huruf besar, huruf kecil, serta angka.',
        )
        return
      }
      if (newPassword !== confirmPassword) {
        await showError('Konfirmasi tidak cocok', 'Password baru dan konfirmasi password harus sama.')
        return
      }
    }

    setSaving(true)
    showLoading('Menyimpan perubahan profil...')
    try {
      const res = await billingRequest<{
        message: string
        user: { username: string; role: 'ADMIN' | 'STAFF' | 'FINANCE' | 'HR' | 'USER'; fullName: string }
        token?: string
      }>('/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: fullName.trim(),
          username: cleanUsername,
          ...(newPassword
            ? {
                currentPassword,
                newPassword,
                confirmPassword,
              }
            : {}),
        }),
      })

      closeNotification()

      // Update current session in storage and memory
      if (session) {
        setAuthSession({
          token: res.token || session.token,
          user: {
            ...session.user,
            username: res.user.username,
            role: res.user.role,
            fullName: res.user.fullName,
          },
        })
      }

      setIsModalOpen(false)
      await showSuccess('Profil Diperbarui', res.message || 'Data akun Anda telah berhasil disimpan.')
    } catch (err) {
      closeNotification()
      await showError('Gagal menyimpan profil', err instanceof Error ? err.message : 'Terjadi kesalahan server.')
    } finally {
      setSaving(false)
    }
  }

  const handleLogout = async () => {
    if (!(await showConfirm('Keluar dari sesi?', 'Anda perlu login kembali untuk mengakses transaksi.', 'Ya, keluar'))) {
      return
    }
    await logoutRequest()
    await showSuccess('Berhasil keluar', 'Sesi Anda telah diakhiri.')
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-8 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-12 py-6" aria-label="Profil pengguna">
        <button
          type="button"
          onClick={() => void handleOpenModal()}
          title="Klik untuk mengedit profil akun"
          className="group flex items-center gap-8 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"
        >
          <span className="flex h-[2.8rem] w-[2.8rem] items-center justify-center rounded-full bg-[#FFFFFF] text-[#0000FF] shadow-xs group-hover:bg-[#EEF2FF]">
            <UserRound aria-hidden="true" size={16} />
          </span>
          {session?.user ? (
            <div className="flex items-center gap-8 text-[1.35rem]">
              <span className="max-w-[16rem] truncate font-semibold leading-[1.4] text-[#000000] group-hover:text-[#0000FF]" title={session.user.fullName || session.user.username}>
                {session.user.fullName || session.user.username}
              </span>
              <span className="rounded-full bg-[#E2E8F0] px-8 py-2 text-[1.1rem] font-bold uppercase leading-[1.35] tracking-wide text-[#0000FF]">
                {session.user.role}
              </span>
            </div>
          ) : (
            <span className="pr-4 text-[1.3rem] leading-[1.4] text-[#000000]">Mode Offline / Tamu</span>
          )}
        </button>

        {session?.user && (
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => void handleOpenModal()}
              title="Edit Profil & Akun"
              aria-label="Edit Profil & Akun"
              className="inline-flex items-center gap-4 rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-10 py-5 text-[1.25rem] font-medium text-[#0000FF] transition-colors hover:bg-[#EEF2FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"
            >
              <UserCog size={14} />
              <span className="phones:hidden">Edit Profil</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Keluar"
              aria-label="Keluar"
              className="inline-flex items-center gap-4 rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-10 py-5 text-[1.25rem] font-medium text-[#000000] transition-colors hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"
            >
              <LogOut size={14} />
              <span className="phones:hidden">Keluar</span>
            </button>
          </div>
        )}
      </div>

      {/* Modal Edit Profil */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-16"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !saving) handleCloseModal()
          }}
        >
          <div className="max-h-[92vh] w-full max-w-[50rem] overflow-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24 shadow-xl font-jakarta text-[#000000]">
            <div className="mb-20 flex items-start justify-between gap-12">
              <div className="flex items-center gap-10">
                <span className="flex h-[3.6rem] w-[3.6rem] shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#0000FF]">
                  <UserCog size={20} />
                </span>
                <div>
                  <h2 className="text-[2.2rem] font-semibold leading-[1.3] text-[#000000]">Edit Profil &amp; Akun</h2>
                  <p className="mt-2 text-[1.35rem] text-[#64748B]">Perbarui nama lengkap, username, atau ubah kata sandi akun Anda.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseModal}
                disabled={saving}
                aria-label="Tutup modal edit profil"
                className="rounded-xl p-8 text-[#64748B] transition-colors hover:bg-[#F1F5F9] hover:text-[#000000]"
              >
                <X size={18} />
              </button>
            </div>

            {loadingProfile ? (
              <div className="py-40 text-center text-[1.4rem] text-[#64748B]">Memuat data profil…</div>
            ) : (
              <form onSubmit={handleSaveProfile} className="space-y-16">
                <div className="space-y-12">
                  <label className="block">
                    <span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Nama Lengkap *</span>
                    <input
                      required
                      maxLength={100}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Masukkan nama lengkap"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-14 py-10 text-[1.45rem] text-[#000000] placeholder:text-[#94A3B8] focus:border-[#0000FF] focus:bg-[#FFFFFF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Username *</span>
                    <input
                      required
                      maxLength={50}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Masukkan username"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-14 py-10 text-[1.45rem] text-[#000000] placeholder:text-[#94A3B8] focus:border-[#0000FF] focus:bg-[#FFFFFF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
                    />
                    <span className="mt-4 block text-[1.2rem] text-[#64748B]">
                      Huruf kecil, angka, titik, strip, atau underscore (3–50 karakter).
                    </span>
                  </label>

                  <div>
                    <span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Hak Akses / Role</span>
                    <div className="flex items-center gap-8 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] px-14 py-10 text-[1.4rem]">
                      {role === 'ADMIN' ? (
                        <Shield size={16} className="text-[#0000FF]" />
                      ) : (
                        <User size={16} className="text-[#475569]" />
                      )}
                      <span className="font-semibold text-[#000000]">{role}</span>
                      <span className="ml-auto text-[1.2rem] text-[#64748B]">(Diatur oleh Administrator)</span>
                    </div>
                  </div>
                </div>

                {/* Section Ubah Password */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-16">
                  <div className="mb-12 flex items-center gap-8">
                    <KeyRound size={16} className="text-[#0000FF]" />
                    <h3 className="text-[1.5rem] font-semibold text-[#000000]">Ubah Kata Sandi (Opsional)</h3>
                  </div>
                  <p className="mb-14 text-[1.25rem] text-[#64748B]">
                    Kosongkan kolom di bawah ini apabila Anda tidak ingin mengubah password akun.
                  </p>

                  <div className="space-y-12">
                    <label className="block">
                      <span className="mb-6 block text-[1.3rem] font-medium text-[#000000]">Password Saat Ini</span>
                      <div className="relative">
                        <input
                          type={showCurrentPassword ? 'text' : 'password'}
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          placeholder="Masukkan password lama"
                          className="w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] py-10 pl-14 pr-40 text-[1.4rem] text-[#000000] placeholder:text-[#94A3B8] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                          aria-label={showCurrentPassword ? 'Sembunyikan password saat ini' : 'Lihat password saat ini'}
                          className="absolute right-12 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#000000]"
                        >
                          {showCurrentPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </label>

                    <label className="block">
                      <span className="mb-6 block text-[1.3rem] font-medium text-[#000000]">Password Baru</span>
                      <div className="relative">
                        <input
                          type={showNewPassword ? 'text' : 'password'}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Minimal 8 karakter (huruf besar, kecil, angka)"
                          className="w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] py-10 pl-14 pr-40 text-[1.4rem] text-[#000000] placeholder:text-[#94A3B8] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPassword(!showNewPassword)}
                          aria-label={showNewPassword ? 'Sembunyikan password baru' : 'Lihat password baru'}
                          className="absolute right-12 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#000000]"
                        >
                          {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </label>

                    <label className="block">
                      <span className="mb-6 block text-[1.3rem] font-medium text-[#000000]">Konfirmasi Password Baru</span>
                      <div className="relative">
                        <input
                          type={showConfirmPassword ? 'text' : 'password'}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Ulangi password baru"
                          className="w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] py-10 pl-14 pr-40 text-[1.4rem] text-[#000000] placeholder:text-[#94A3B8] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                          aria-label={showConfirmPassword ? 'Sembunyikan konfirmasi password' : 'Lihat konfirmasi password'}
                          className="absolute right-12 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#000000]"
                        >
                          {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </label>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-10 pt-8 border-t border-[#E2E8F0]">
                  <button
                    type="button"
                    onClick={handleCloseModal}
                    disabled={saving}
                    className="min-h-[4rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-8 text-[1.4rem] font-semibold text-[#475569] transition-colors hover:bg-[#F1F5F9]"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex min-h-[4rem] items-center gap-6 rounded-xl border border-[#0000FF] bg-[#0000FF] px-20 py-8 text-[1.4rem] font-semibold text-white shadow-sm transition-colors hover:bg-[#0000D0] disabled:opacity-60"
                  >
                    {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  )
}
