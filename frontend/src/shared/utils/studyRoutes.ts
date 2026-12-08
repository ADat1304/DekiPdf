import { matchPath } from 'react-router';

export function isStudyLearnPath(pathname: string): boolean {
  return Boolean(
    pathname === '/study/all/learn' ||
      matchPath('/study/file/:fileId/learn', pathname) ||
      matchPath('/study/doc/:docId/learn', pathname),
  );
}
