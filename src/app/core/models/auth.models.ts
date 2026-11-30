export interface UserProfile {
  id: string;
  email: string;
  username: string;
  display_name: string;
  system_role: 'user' | 'admin';
  timezone: string;
  created_at: string;
}

export interface Workspace {
  id: string;
  owner_id: string;
  name: string;
  ws_type: 'personal' | 'team';
  visibility: 'private' | 'shared';
  created_at: string;
}

export interface WorkspaceContext {
  id: string;
  workspace_id: string;
  name: string;
  color_hex: string;
  icon: string | null;
  sort_order: number;
}
