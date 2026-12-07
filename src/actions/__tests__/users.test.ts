import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createUser, updateUser, toggleUserStatus, deleteUser, updateProfile } from '../users';
import { requirePermission } from '@/lib/permissions';
import { db } from '../../../test/prisma-mock';
import { Module } from '@/generated/prisma';
import bcrypt from 'bcryptjs';

// Mock transaction
vi.mock('@/lib/transaction', () => {
  return {
    withTransaction: vi.fn().mockImplementation(async (options, action) => {
      return await action(db);
    })
  };
});

// Mock Next.js cache
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn()
}));

vi.mock('@/lib/permissions', () => ({
  requirePermission: vi.fn().mockResolvedValue(true)
}));

vi.mock('@/auth', () => ({
  auth: vi.fn().mockResolvedValue({
    user: { id: 'u-1', name: 'Test User', role: 'Super Admin' }
  })
}));

// Mock bcrypt
vi.mock('bcryptjs', () => ({
  default: {
    hash: vi.fn().mockResolvedValue('hashed_password')
  }
}));

describe('User Actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('createUser', () => {
    it('should hash password and create a user', async () => {
      vi.mocked(db.user.findUnique).mockResolvedValue(null);
      const mockUser = { id: 'u-1', email: 'test@example.com', password: 'hashed_password' };
      vi.mocked(db.user.create).mockResolvedValue(mockUser as any);

      const result = await createUser({ email: 'test@example.com', password: 'plain_password', roleId: 'r-1' });

      expect(bcrypt.hash).toHaveBeenCalledWith('plain_password', 10);
      expect(db.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: 'test@example.com',
            password: 'hashed_password',
            roleId: 'r-1',
          }),
        })
      );
      // Ensure password is not returned
      if (result.success) {
        expect(result.data).not.toHaveProperty('password');
        expect(result.data.id).toBe('u-1');
      } else {
        throw new Error("Action failed");
      }
    });
  });

  describe('toggleUserStatus', () => {
    it('should update isActive status', async () => {
      vi.mocked(db.user.findUnique).mockResolvedValue({ id: 'u-1', isActive: true } as any);
      const mockUser = { id: 'u-1', isActive: false };
      vi.mocked(db.user.update).mockResolvedValue(mockUser as any);

      const result = await toggleUserStatus({ id: 'u-1', isActive: false });

      expect(db.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'u-1' },
          data: { isActive: false },
        })
      );
      if (result.success) {
        expect(result.data).toEqual(mockUser);
      } else {
        throw new Error("Action failed");
      }
    });
  });

  describe('deleteUser', () => {
    it('should delete another user when authorized', async () => {
      vi.mocked(db.user.findUnique).mockResolvedValue({
        id: 'u-2',
        email: 'target@example.com',
        isActive: true,
        role: { name: 'Operator' },
      } as any);
      vi.mocked(db.user.delete).mockResolvedValue({ id: 'u-2' } as any);

      const result = await deleteUser({ id: 'u-2' });

      expect(requirePermission).toHaveBeenCalledWith([Module.SETTINGS, Module.USERS], 'canDelete');
      expect(db.user.delete).toHaveBeenCalledWith({ where: { id: 'u-2' } });
      expect(result.success).toBe(true);
    });

    it('should return self-deletion error when attempting to delete own account', async () => {
      vi.mocked(db.user.findUnique).mockResolvedValue({
        id: 'u-1',
        email: 'self@example.com',
        isActive: true,
        role: { name: 'Super Admin' },
      } as any);

      const result = await deleteUser({ id: 'u-1' });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.message).toContain('cannot delete your own account');
      }
      expect(db.user.delete).not.toHaveBeenCalled();
    });
  });
});
