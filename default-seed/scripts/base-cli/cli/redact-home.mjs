import { homedir } from 'node:os';

export function redactHomePaths(text) {
 return text.replaceAll(homedir(), '~')
  .replace(/\/(?:Users|home)\/[^/\s:)'"<>]+/g, '~')
  .replace(/[A-Za-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+[^\\/\r\n:)'"<>]+/gi, '~');
}
