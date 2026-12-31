import React, { useEffect, useState } from 'react';
import { AppUser, UserRole } from '../types';
import { getUsers, createUser, updateUser, deleteUser } from '../services/api';
import { hashPassword } from '../services/auth';
import { PlusIcon } from '../components/icons';
import ConfirmationModal from '../components/ConfirmationModal';
import toast from 'react-hot-toast';

interface UsersViewProps {
  currentUser: AppUser;
  onCurrentUserUpdated: (user: AppUser) => void;
}

const ROLE_BADGES: Record<UserRole, string> = {
  [UserRole.MasterAdmin]: 'bg-purple-100 text-purple-700 border border-purple-200',
  [UserRole.Admin]: 'bg-indigo-100 text-indigo-700 border border-indigo-200',
  [UserRole.Manager]: 'bg-amber-100 text-amber-700 border border-amber-200',
  [UserRole.Staff]: 'bg-slate-100 text-slate-700 border border-slate-200',
};

const UsersView: React.FC<UsersViewProps> = ({ currentUser, onCurrentUserUpdated }) => {
  const [users, setUsers] = useState<AppUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AppUser | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState<{ isOpen: boolean; user: AppUser | null }>({
    isOpen: false,
    user: null,
  });

  const isMasterAdmin = currentUser.role === UserRole.MasterAdmin;
  const canManageUsers = currentUser.role === UserRole.MasterAdmin || currentUser.role === UserRole.Admin;

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const data = await getUsers();
      setUsers(data);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load users');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  const handleSave = async (formData: {
    name: string;
    username: string;
    password: string;
    role: UserRole;
    is_active: boolean;
  }) => {
    if (!formData.name.trim() || formData.name.trim().length < 2) {
      toast.error('Name must be at least 2 characters');
      return;
    }
    if (!formData.username.trim() || formData.username.trim().length < 3) {
      toast.error('Username must be at least 3 characters');
      return;
    }
    if (!editingUser && formData.password.length < 6) {
      toast.error('Password must be at least 6 characters');
      return;
    }
    if (editingUser && formData.password && formData.password.length < 6) {
      toast.error('New password must be at least 6 characters');
      return;
    }

    // Protect Master Admin role
    if (!isMasterAdmin && formData.role === UserRole.MasterAdmin) {
      toast.error('Only a Master Admin can assign the Master Admin role');
      return;
    }

    try {
      if (editingUser) {
        const updates: any = {
          name: formData.name.trim(),
          username: formData.username.trim(),
          role: formData.role,
          is_active: formData.is_active,
        };
        if (formData.password) {
          updates.password_hash = await hashPassword(formData.password);
        }
        const updated = await updateUser(editingUser.id, updates);
        if (updated.id === currentUser.id) {
          onCurrentUserUpdated(updated);
        }
        toast.success('User updated successfully');
      } else {
        const password_hash = await hashPassword(formData.password);
        await createUser({
          name: formData.name.trim(),
          username: formData.username.trim(),
          password_hash,
          role: formData.role,
          is_active: formData.is_active,
        });
        toast.success('User created successfully');
      }

      setIsModalOpen(false);
      setEditingUser(null);
      fetchUsers();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save user');
    }
  };

  const handleDeleteClick = (user: AppUser) => {
    if (user.id === currentUser.id) {
      toast.error('You cannot delete your own account');
      return;
    }
    if (user.role === UserRole.MasterAdmin) {
      const masterCount = users.filter((u) => u.role === UserRole.MasterAdmin).length;
      if (masterCount <= 1) {
        toast.error('Cannot delete the only Master Admin');
        return;
      }
      if (!isMasterAdmin) {
        toast.error('Only a Master Admin can delete another Master Admin');
        return;
      }
    }
    setDeleteConfirmation({ isOpen: true, user });
  };

  const onConfirmDelete = async () => {
    if (!deleteConfirmation.user) return;
    try {
      await deleteUser(deleteConfirmation.user.id);
      toast.success('User removed');
      fetchUsers();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete user');
    }
  };

  const filteredUsers = users.filter(
    (u) =>
      u.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      u.username.toLowerCase().includes(searchTerm.toLowerCase()) ||
      u.role.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (loading) {
    return <div className="p-8 text-center text-slate-500 animate-pulse">Loading Users...</div>;
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-20">
      <div className="flex flex-col px-4 rounded-lg sm:flex-row justify-between items-start sm:items-center gap-4 sticky top-0 bg-slate-50 z-10 py-4 shadow-sm">
        <div>
          <h1 className="text-3xl font-bold text-slate-800">User Management</h1>
          <p className="text-sm text-slate-500">
            {users.length} {users.length === 1 ? 'Account' : 'Accounts'} • Signed in as{' '}
            <span className="font-semibold text-indigo-600">{currentUser.name}</span> ({currentUser.role})
          </p>
        </div>
        {canManageUsers && (
          <button
            onClick={() => {
              setEditingUser(null);
              setIsModalOpen(true);
            }}
            className="w-full sm:w-auto bg-indigo-600 cursor-pointer text-white px-6 py-3 rounded-xl shadow-lg hover:bg-indigo-700 active:scale-95 transition flex items-center justify-center font-bold"
          >
            <PlusIcon className="mr-2" /> Add User
          </button>
        )}
      </div>

      <div className="relative">
        <input
          type="text"
          placeholder="Search by name, username, or role..."
          className="w-full p-4 pl-12 rounded-xl border-none shadow-sm bg-white focus:ring-2 focus:ring-indigo-500 transition"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <span className="absolute left-4 top-4 text-slate-400">🔍</span>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500 font-bold">
                <th className="py-3.5 px-5">User</th>
                <th className="py-3.5 px-5">Username</th>
                <th className="py-3.5 px-5">Role</th>
                <th className="py-3.5 px-5">Status</th>
                {canManageUsers && <th className="py-3.5 px-5 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredUsers.map((user) => {
                const isSelf = user.id === currentUser.id;
                const canEditThis = isMasterAdmin || (canManageUsers && user.role !== UserRole.MasterAdmin);
                return (
                  <tr key={user.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-4 px-5 font-semibold text-slate-800">
                      {user.name}
                      {isSelf && (
                        <span className="ml-2 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-600">
                          You
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-5 font-mono text-slate-600">{user.username}</td>
                    <td className="py-4 px-5">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${ROLE_BADGES[user.role] || ROLE_BADGES[UserRole.Staff]}`}>
                        {user.role}
                      </span>
                    </td>
                    <td className="py-4 px-5">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          user.is_active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {user.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    {canManageUsers && (
                      <td className="py-4 px-5 text-right space-x-2">
                        {canEditThis && (
                          <button
                            onClick={() => {
                              setEditingUser(user);
                              setIsModalOpen(true);
                            }}
                            className="px-3 py-1.5 text-xs font-bold text-indigo-600 hover:bg-indigo-50 rounded-lg cursor-pointer transition"
                          >
                            Edit
                          </button>
                        )}
                        {canEditThis && !isSelf && (
                          <button
                            onClick={() => handleDeleteClick(user)}
                            className="px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50 rounded-lg cursor-pointer transition"
                          >
                            Delete
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={canManageUsers ? 5 : 4} className="py-8 text-center text-slate-400">
                    No users found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isModalOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6 border-b bg-slate-50 flex justify-between items-center">
              <h2 className="text-lg font-bold text-slate-800">{editingUser ? 'Edit User' : 'Add New User'}</h2>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-500 hover:text-slate-800 text-2xl leading-none cursor-pointer rounded-lg p-1 hover:bg-slate-200 transition"
              >
                &times;
              </button>
            </div>
            <UserForm
              initialData={editingUser}
              isMasterAdmin={isMasterAdmin}
              isSelf={editingUser?.id === currentUser.id}
              onSave={handleSave}
            />
          </div>
        </div>
      )}

      <ConfirmationModal
        isOpen={deleteConfirmation.isOpen}
        onClose={() => setDeleteConfirmation({ isOpen: false, user: null })}
        onConfirm={onConfirmDelete}
        title="Delete User"
        message={`Are you sure you want to delete "${deleteConfirmation.user?.name}"?`}
        confirmLabel="Delete User"
      />
    </div>
  );
};

const UserForm: React.FC<{
  initialData: AppUser | null;
  isMasterAdmin: boolean;
  isSelf: boolean;
  onSave: (data: { name: string; username: string; password: string; role: UserRole; is_active: boolean }) => void;
}> = ({ initialData, isMasterAdmin, isSelf, onSave }) => {
  const [name, setName] = useState(initialData?.name || '');
  const [username, setUsername] = useState(initialData?.username || '');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>(initialData?.role || UserRole.Staff);
  const [isActive, setIsActive] = useState<boolean>(initialData?.is_active ?? true);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({ name, username, password, role, is_active: isActive });
  };

  const availableRoles = isMasterAdmin
    ? Object.values(UserRole)
    : Object.values(UserRole).filter((r) => r !== UserRole.MasterAdmin);

  return (
    <form onSubmit={handleSubmit} className="p-6 space-y-4">
      <div>
        <label className="block text-sm font-bold text-slate-700 mb-1">Full Name</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full p-2.5 border rounded-xl"
          placeholder="e.g. Ali Khan"
          required
        />
      </div>

      <div>
        <label className="block text-sm font-bold text-slate-700 mb-1">Username</label>
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="w-full p-2.5 border rounded-xl font-mono"
          placeholder="e.g. alikhan"
          required
        />
      </div>

      <div>
        <label className="block text-sm font-bold text-slate-700 mb-1">
          {initialData ? 'New Password (leave blank to keep current)' : 'Password'}
        </label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full p-2.5 border rounded-xl"
          placeholder={initialData ? '••••••••' : 'Minimum 6 characters'}
          required={!initialData}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-bold text-slate-700 mb-1">Role</label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            disabled={isSelf && initialData?.role === UserRole.MasterAdmin}
            className="w-full p-2.5 border rounded-xl bg-white disabled:bg-slate-100"
          >
            {availableRoles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-bold text-slate-700 mb-1">Status</label>
          <select
            value={isActive ? 'active' : 'inactive'}
            onChange={(e) => setIsActive(e.target.value === 'active')}
            disabled={isSelf}
            className="w-full p-2.5 border rounded-xl bg-white disabled:bg-slate-100"
          >
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </div>

      <button
        type="submit"
        className="w-full bg-indigo-600 hover:bg-indigo-700 text-white py-3 rounded-xl font-bold shadow-lg transition cursor-pointer mt-2"
      >
        {initialData ? 'Update User' : 'Create User'}
      </button>
    </form>
  );
};

export default UsersView;
