export const isWindows = process.platform === 'win32';
export const windowsInvalidName = /[<>:"|?*]/;

export const NO_TAGS = '** no tags **';
export const defaultInclude: string[] = ['*'];
export const defaultExclude: string[] = ['node_modules', 'dist', 'build', 'out'];
