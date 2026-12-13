import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function preview(
  data: Buffer,
  mode: 'text' | 'image' | 'ocr',
  offset: number,
  limit: number,
): Promise<Buffer> {
  if (data.length > 20 * 1024 * 1024)
    throw new Error('Preview limit: 20 MiB. Download the attachment instead.');
  if (mode === 'ocr' && process.env.FEISHU_OCR !== 'true')
    throw new Error(
      'Local OCR is disabled. Set FEISHU_OCR=true and install the OCR dependencies.',
    );
  const script = fileURLToPath(
    new URL('../../../scripts/preview.py', import.meta.url),
  );
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.platform === 'win32' ? 'python' : 'python3',
      ['-I', '-X', 'utf8', script, mode, String(offset), String(limit)],
      {
        encoding: 'buffer',
        timeout: mode === 'ocr' ? 35000 : 12000,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          LANG: 'C.UTF-8',
          FEISHU_LEGACY_OFFICE: process.env.FEISHU_LEGACY_OFFICE,
          FEISHU_OCR_LANG: process.env.FEISHU_OCR_LANG,
          TESSDATA_PREFIX: process.env.TESSDATA_PREFIX,
          ANTIWORDHOME: process.env.ANTIWORDHOME,
          OMP_THREAD_LIMIT: '1',
        },
      },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        const error = stderr.toString();
        const reason = error.includes('legacy reader')
          ? 'Legacy Office needs FEISHU_LEGACY_OFFICE=true and a local reader (antiword, xlrd or olefile).'
          : error.includes('OCR limit')
            ? 'OCR limit exceeded. Split the PDF into up to 6 pages per file.'
            : error.includes('ModuleNotFoundError') ||
                error.includes('FileNotFoundError')
              ? 'Missing optional local reader. Check Pillow, pypdf, pypdfium2, Tesseract or the legacy Office readers.'
              : 'Unsupported, damaged or over-limit attachment. Check Python 3 and use download_feishu_attachments.';
        reject(new Error(reason));
      },
    );
    child.stdin!.on('error', (err) => {
      if ((err as NodeJS.ErrnoException).code !== 'EPIPE') reject(err);
    });
    child.stdin!.end(data);
  });
}
