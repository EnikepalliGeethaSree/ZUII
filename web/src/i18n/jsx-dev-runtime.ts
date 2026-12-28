// @ts-ignore: React ships no types for its development runtime
import * as R from 'react/jsx-dev-runtime';
import { translateProps } from './index';
export const Fragment = R.Fragment;
export const jsxDEV = (type: any, props: any, key: any, many: boolean, source: any, self: any) => { const p = translateProps(type, props); return R.jsxDEV(type, p, key, many && Array.isArray(p?.children), source, self); };
