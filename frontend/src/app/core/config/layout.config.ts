export interface LayoutConfig {
  appConfiguration: {
    type?: 'navbar' | 'sidebar';
    theme?: 'light' | 'dark';
    sidebarPosition?: 'right' | 'left';
    showSidebarToggle?: boolean;
    showAgentChat?: boolean;
    showUserProfileView?: boolean;
    showNotifications?: boolean;
    logoLocationHeader?: boolean;
    collapsed?: boolean;
    isMobile?: boolean;        // ← was required, now optional
    isFixed?: boolean;
    [key: string]: any;        // ← allows dynamic key assignment
  };
  theme: {
    name: string;
    primary?: string;          // ← now optional
    secondary?: string;        // ← now optional
    background?: string;       // ← now optional
    text?: string;             // ← now optional
    darkMode?: boolean;        // ← now optional
  };
  typography: {
    fontFamily: string;
    headingFont: string;
    bodyFont: string;
  };
}

export const defaultConfig: LayoutConfig = {
  appConfiguration: {
    type: 'sidebar',
    theme: 'light',
    sidebarPosition: 'left',
    logoLocationHeader: true,
    showSidebarToggle: false,
    showAgentChat: false,
    showUserProfileView: true,
    showNotifications: false,
    collapsed: false,
    isMobile: false,
    isFixed: true,
  },
  theme: {
    name: 'theme-1',
    primary: '#2563eb',
    secondary: '#4f46e5',
    background: '#ffffff',
    text: '#1f2937',
    darkMode: false
  },
  typography: {
    fontFamily: "'DM Sans', sans-serif",
    headingFont: "'Poppins', sans-serif",
    bodyFont: "'DM Sans', sans-serif"
  }
};
