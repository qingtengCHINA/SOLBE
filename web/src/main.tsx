/*
 * SOLBE Web. Copyright (C) 2026 the SOLBE contributors.
 * Ported from the SOLBE iOS app by shibten. Film engine adapted from spektrafilm by Andrea Volpato.
 * This program is free software under the GNU General Public License version 3; see LICENSE. It comes with no warranty.
 */
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { boot } from './app/controller';
import './styles.css';

void boot();
createRoot(document.getElementById('root')!).render(<App />);
