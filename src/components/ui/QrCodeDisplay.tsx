import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download } from 'lucide-react';
import { Button } from './Button';

export function QrCodeDisplay({
  value,
  label,
  size = 180,
  downloadName,
}: {
  value: string;
  label?: string;
  size?: number;
  downloadName?: string;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      color: { dark: '#252D38', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  return (
    <div className="flex flex-col items-center gap-2">
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={label ?? 'QR Code'}
          width={size}
          height={size}
          className="rounded-[8px] border border-[#C9D2DC] bg-white p-1"
        />
      ) : (
        <div
          style={{ width: size, height: size }}
          className="rounded-[8px] border border-[#C9D2DC] bg-[#F0F3F6] flex items-center justify-center text-xs text-[#4F5C6A]"
        >
          Generating QR...
        </div>
      )}
      {label && <p className="text-xs text-[#4F5C6A] text-center">{label}</p>}
      {downloadName && dataUrl && (
        <a href={dataUrl} download={downloadName}>
          <Button type="button" variant="secondary" size="sm">
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download QR
          </Button>
        </a>
      )}
    </div>
  );
}
