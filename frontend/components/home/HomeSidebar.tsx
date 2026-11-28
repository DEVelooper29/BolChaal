'use client';

import { Bot, Compass, House, Settings2, Terminal } from 'lucide-react';

type HomeSidebarProps = { onConsole: () => void };

export default function HomeSidebar({ onConsole }: HomeSidebarProps) {
  return <aside className="home-sidebar" aria-label="Application navigation">
    <div className="home-sidebar-mark"><Bot size={20} strokeWidth={2.4}/></div>
    <nav>
      <span className="home-sidebar-link is-active" aria-current="page" title="Home"><House size={19}/><span>Home</span></span>
      <a className="home-sidebar-link" href="#voice-navigation" title="Navigate"><Compass size={19}/><span>Navigate</span></a>
      <button type="button" className="home-sidebar-link" onClick={onConsole} title="Developer console"><Terminal size={19}/><span>Console</span></button>
      <a className="home-sidebar-link" href="#settings" title="Settings"><Settings2 size={19}/><span>Settings</span></a>
    </nav>
  </aside>;
}
