'use server';

export interface ContactFormState {
  success: boolean;
  error?: string;
  submitted: boolean;
}

export async function submitContactForm(
  prevState: ContactFormState | null,
  formData: FormData,
): Promise<ContactFormState> {
  const field = (key: string) => String(formData.get(key) || '').trim();
  const name = field('name'), email = field('email'), phone = field('phone'), service = field('service'), message = field('message');

  // Validate required fields
  if (!name || !email || !message) {
    return { success: false, error: 'Name, email, and message are required.', submitted: false };
  }

  // Validate email format
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return { success: false, error: 'Please provide a valid email address.', submitted: false };
  }
  if (name.length > 200 || email.length > 255 || phone.length > 100 || service.length > 200 || message.length > 5000) {
    return { success: false, error: 'Please shorten the fields and try again.', submitted: false };
  }

  try {
    const { saveContactMessage } = await import('@/services/websiteWorkspaceService');
    await saveContactMessage({ name, email, phone, service, message });

    return { success: true, submitted: true };
  } catch (error) {
    console.error('[Contact Form Error]', error);
    return { success: false, error: 'Something went wrong. Please try again later.', submitted: false };
  }
}
