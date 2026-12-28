import * as R from 'react/jsx-runtime';
import { translateProps } from './index';
export const Fragment = R.Fragment;
export const jsx: typeof R.jsx = (type, props, key) => R.jsx(type, translateProps(type, props), key);
export const jsxs: typeof R.jsxs = (type, props, key) => { const p = translateProps(type, props); return (Array.isArray((p as any)?.children) ? R.jsxs : R.jsx)(type, p, key); };
