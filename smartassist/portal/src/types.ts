export type List<T> = { items: T[]; total: number };

export type Config = {
  brand?: string;
  company?: string;
  support_email?: string;
  support_phone?: string;
  native_console_url?: string;
  features?: Record<string, boolean>;
};

export type Comment = {
  id: string;
  body: string;
  internal?: boolean;
  author?: string;
  author_name?: string;
  author_id?: string;
  created_at: string;
};

export type Ticket = {
  id: string;
  number: string;
  customer_id?: string | null;
  device_id?: string | null;
  name?: string;
  email?: string;
  phone?: string;
  subject: string;
  description: string;
  status: string;
  priority: string;
  assigned_to?: string | null;
  created_at: string;
  updated_at: string;
  comments?: Comment[];
};

export type Release = {
  id: string;
  version: string;
  platform: string;
  architecture: string;
  published_at: string;
  sha256: string;
  size_bytes: number;
  download_url: string;
  signature_verified: boolean;
};
