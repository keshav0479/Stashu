export const MAX_FILE_MB = 50;

export function fileSizeError(file: Pick<File, 'size'>, maxMB = MAX_FILE_MB) {
  if (!file.size) return 'That file is empty. Choose another file.';
  return file.size > maxMB * 1024 * 1024 ? `That file is over ${maxMB} MB.` : null;
}
