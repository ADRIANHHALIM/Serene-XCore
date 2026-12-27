import React from 'react';
import { attemptChunkReload, isChunkLoadError } from '../utils/chunkRecovery';

export default class RouteErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, isChunkError: false };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      isChunkError: isChunkLoadError(error),
    };
  }

  componentDidCatch(error) {
    if (isChunkLoadError(error)) {
      attemptChunkReload();
    }
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="flex min-h-screen items-center justify-center bg-[#F2F1F8] p-6 text-slate-900 dark:bg-[#0A0A0B] dark:text-slate-100"
      >
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-[#483AA0] dark:text-[#b4a9ff]">
            {this.state.isChunkError ? 'Pembaruan modul' : 'Kendala tampilan'}
          </p>
          <h1 className="mt-2 text-lg font-semibold">
            {this.state.isChunkError
              ? 'Halaman perlu dimuat ulang'
              : 'Modul gagal ditampilkan'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {this.state.isChunkError
              ? 'Versi aplikasi baru mungkin telah tersedia atau koneksi terputus saat mengunduh modul. Muat ulang halaman untuk mengambil berkas terbaru.'
              : 'Terjadi kesalahan saat membuka halaman ini. Muat ulang halaman atau kembali ke beranda.'}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#483AA0] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#3b2f88] active:bg-[#312673] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#483AA0]"
            >
              Muat ulang halaman
            </button>
            <a
              href="/"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#483AA0] dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 dark:active:bg-slate-700"
            >
              Kembali ke beranda
            </a>
          </div>
        </div>
      </div>
    );
  }
}
