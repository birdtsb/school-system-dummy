'use server';

import { redirect } from 'next/navigation';
import { signIn, signOut } from '@/lib/auth';

export async function loginAction(formData: FormData) {
  const ok = await signIn(String(formData.get('username') ?? ''), String(formData.get('password') ?? ''));
  redirect(ok ? '/' : '/login?err=1');
}

export async function logoutAction() {
  await signOut();
  redirect('/login');
}
