'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Center, Loader } from '@mantine/core';

/**
 * Desenha as páginas do PDF em canvas (pdf.js). Um <iframe> não serve de preview no celular:
 * o Chrome do Android não exibe PDF embutido e o Safari do iPhone mostra só a primeira página.
 */
export function PdfPreview({ file, blurred }: { file: Blob; blurred: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | undefined;
    const target = container.current!;
    target.replaceChildren();
    setLoading(true);
    setError(null);

    (async () => {
      // carregado só no navegador; a versão "legacy" cobre celulares mais antigos
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();

      const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
      destroy = () => void task.destroy();
      const pdf = await task.promise;

      for (let n = 1; n <= pdf.numPages && !cancelled; n++) {
        const page = await pdf.getPage(n);
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.cssText = 'display:block;width:100%;height:auto;background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.25)';
        canvas.setAttribute('aria-label', `Página ${n} de ${pdf.numPages}`);
        await page.render({ canvas, viewport }).promise;
        if (cancelled) return;
        target.appendChild(canvas);
        setLoading(false);
      }
    })().catch((e: Error) => {
      if (cancelled) return;
      setError(e.message);
      setLoading(false);
    });

    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [file]);

  return (
    <>
      {error && (
        <Alert color="red" title="Não foi possível exibir o preview">
          {error}
        </Alert>
      )}
      {loading && (
        <Center h={200}>
          <Loader />
        </Center>
      )}
      <Box
        ref={container}
        maw={800}
        mx="auto"
        style={{ display: 'flex', flexDirection: 'column', gap: 16, filter: blurred ? 'blur(8px)' : undefined }}
      />
    </>
  );
}
