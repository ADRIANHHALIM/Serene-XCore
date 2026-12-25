import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileText,
  GraduationCap,
  Lock,
  RotateCcw,
  ScanLine,
  Share2,
  Users,
} from 'lucide-react';

const FLOWS = [
  {
    id: 'dokter',
    label: 'Antar dokter',
    kicker: 'Klinis',
    deckLabel: 'Alur klinis',
    summary: 'Dari pembacaan radiolog ke diskusi rencana perawatan bersama dokter perujuk.',
    Icon: Users,
    steps: [
      {
        code: '01',
        title: 'Radiolog',
        caption: 'Baca citra pasien dan tandai temuan pada irisan MPR.',
        meta: 'MPR · 3D CBCT',
        artifact: 'mpr',
      },
      {
        code: '02',
        title: 'Bagikan kasus',
        caption: 'Kirim kasus lengkap ke dokter perujuk dengan izin baca atau edit per kasus dan klinik.',
        meta: 'Izin per kasus & klinik',
        artifact: 'share',
      },
      {
        code: '03',
        title: 'Dokter perujuk',
        caption: 'Tinjau anotasi dan laporan bersama pasien untuk membahas rencana perawatan.',
        meta: 'Anotasi · Laporan PDF',
        artifact: 'review',
      },
    ],
  },
  {
    id: 'mahasiswa',
    label: 'Mahasiswa & DPJP',
    kicker: 'Akademik',
    deckLabel: 'Alur akademik',
    summary: 'Pengajuan analisis kasus mahasiswa, tinjauan supervisor, hingga persetujuan terkunci.',
    Icon: GraduationCap,
    steps: [
      {
        code: '01',
        title: 'Mahasiswa',
        caption: 'Ajukan analisis kasus kepada supervisor atau DPJP di RSGM atau FKG.',
        meta: 'Draft → Pending review',
        artifact: 'submit',
      },
      {
        code: '02',
        title: 'Supervisor / DPJP',
        caption: 'Tinjau hasil analisis. Kirim catatan kepada mahasiswa jika perlu revisi.',
        meta: 'Siklus revisi DPJP ↔ Mahasiswa',
        artifact: 'supervise',
      },
      {
        code: '03',
        title: 'Persetujuan',
        caption: 'Mahasiswa mengirim ulang hasil revisi untuk disetujui DPJP.',
        meta: 'Final · Terkunci',
        artifact: 'approve',
      },
    ],
  },
];

function StepArtifact({ kind, active }) {
  if (kind === 'mpr') {
    return (
      <div className="lp-art" aria-hidden="true">
        <span className="lp-art-reticle">
          <i />
          <i />
        </span>
        <span className="lp-art-chip">Aksial</span>
        <span className="lp-art-chip">Koronal</span>
        <span className="lp-art-chip">Sagital</span>
      </div>
    );
  }
  if (kind === 'share') {
    return (
      <div className="lp-art" aria-hidden="true">
        <Share2 size={13} strokeWidth={1.8} />
        <span className={`lp-art-chip${active ? ' is-accent' : ''}`}>Baca</span>
        <span className="lp-art-chip">Edit</span>
        <span className="lp-art-chip">Cabut akses</span>
      </div>
    );
  }
  if (kind === 'review') {
    return (
      <div className="lp-art" aria-hidden="true">
        <FileText size={13} strokeWidth={1.8} />
        <span className="lp-art-chip">Anotasi</span>
        <span className="lp-art-chip">Implan</span>
        <span className={`lp-art-chip${active ? ' is-accent' : ''}`}>PDF</span>
      </div>
    );
  }
  if (kind === 'submit') {
    return (
      <div className="lp-art" aria-hidden="true">
        <span className="lp-art-chip">Draft</span>
        <span className="lp-art-sep">→</span>
        <span className={`lp-art-chip${active ? ' is-accent' : ''}`}>Diajukan ke DPJP</span>
      </div>
    );
  }
  if (kind === 'supervise') {
    return (
      <div className="lp-art" aria-hidden="true">
        <span className={`lp-art-chip${active ? ' is-accent' : ''}`}>Setujui</span>
        <span className="lp-art-chip">
          <RotateCcw size={11} strokeWidth={1.9} />
          Revisi
        </span>
        <span className="lp-art-chip">Tolak</span>
      </div>
    );
  }
  return (
    <div className="lp-art" aria-hidden="true">
      <span className={`lp-art-chip${active ? ' is-accent' : ''}`}>
        <Check size={12} strokeWidth={2.2} />
        Disetujui
      </span>
      <span className="lp-art-chip">
        <Lock size={11} strokeWidth={1.9} />
        Terkunci
      </span>
    </div>
  );
}

export default function LandingWorkflow3D() {
  const sectionRef = useRef(null);
  const stageRef = useRef(null);
  const worldRef = useRef(null);
  const manualLockUntilRef = useRef(0);
  const tiltTargetRef = useRef({ rx: 0, ry: 0 });
  const tiltCurrentRef = useRef({ rx: 0, ry: 0 });

  const [activeFlow, setActiveFlow] = useState(0);
  const [activeStep, setActiveStep] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  // Scroll-synchronized progression through Flow 0 (0..2) -> Flow 1 (3..5) on tall sticky viewports
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    let rafId = 0;

    function syncFromScroll() {
      if (Date.now() < manualLockUntilRef.current) return;
      if (window.innerWidth <= 880 || window.innerHeight <= 700 || reducedMotion) return;
      const stage = stageRef.current;
      if (!stage) return;
      const { top, height } = section.getBoundingClientRect();
      const scrollable = height - stage.offsetHeight;
      if (scrollable < 24) return;
      // Only drive state while user is actively scrolling inside the sticky section
      if (top > 12 || top < -(scrollable + 12)) return;
      const ratio = Math.min(0.999, Math.max(0, -top / scrollable));
      const slot = Math.min(5, Math.floor(ratio * 6));
      const nextFlow = slot < 3 ? 0 : 1;
      const nextStep = slot % 3;
      setActiveFlow((prev) => (prev === nextFlow ? prev : nextFlow));
      setActiveStep((prev) => (prev === nextStep ? prev : nextStep));
    }

    function onScroll() {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(syncFromScroll);
    }

    syncFromScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [reducedMotion]);

  // Smooth damped 3D pointer parallax on desktop (disabled on touch & reduced motion)
  useEffect(() => {
    if (reducedMotion) return;
    const stage = stageRef.current;
    const world = worldRef.current;
    if (!stage || !world) return;

    let rafId = 0;
    let running = false;

    const tick = () => {
      const cur = tiltCurrentRef.current;
      const tgt = tiltTargetRef.current;
      cur.rx += (tgt.rx - cur.rx) * 0.1;
      cur.ry += (tgt.ry - cur.ry) * 0.1;
      world.style.setProperty('--tilt-x', `${cur.rx.toFixed(3)}deg`);
      world.style.setProperty('--tilt-y', `${cur.ry.toFixed(3)}deg`);
      if (Math.abs(tgt.rx - cur.rx) > 0.015 || Math.abs(tgt.ry - cur.ry) > 0.015) {
        rafId = requestAnimationFrame(tick);
      } else {
        running = false;
      }
    };

    const kick = () => {
      if (!running) {
        running = true;
        rafId = requestAnimationFrame(tick);
      }
    };

    const onMove = (e) => {
      if (e.pointerType === 'touch' || window.innerWidth <= 880) return;
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      tiltTargetRef.current = {
        rx: Math.max(-3.2, Math.min(3.2, -ny * 6.4)),
        ry: Math.max(-4.2, Math.min(4.2, nx * 8.4)),
      };
      kick();
    };

    const onLeave = () => {
      tiltTargetRef.current = { rx: 0, ry: 0 };
      kick();
    };

    stage.addEventListener('pointermove', onMove, { passive: true });
    stage.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(rafId);
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerleave', onLeave);
    };
  }, [reducedMotion]);

  const jumpTo = useCallback(
    (flowIndex, stepIndex = 0, syncScroll = true) => {
      manualLockUntilRef.current = Date.now() + 900;
      setActiveFlow(flowIndex);
      setActiveStep(stepIndex);

      if (!syncScroll || window.innerWidth <= 880 || window.innerHeight <= 700 || reducedMotion) {
        return;
      }
      const section = sectionRef.current;
      const stage = stageRef.current;
      if (!section || !stage) return;
      const rect = section.getBoundingClientRect();
      const scrollable = section.offsetHeight - stage.offsetHeight;
      if (scrollable < 24) return;
      // Only align scroll if the user is already viewing the workflow section
      if (rect.top <= 40 && rect.bottom >= stage.offsetHeight - 40) {
        const slot = flowIndex * 3 + stepIndex;
        const targetOffset = ((slot + 0.35) / 6) * scrollable;
        const sectionTopDoc = window.scrollY + rect.top;
        window.scrollTo({
          top: Math.round(sectionTopDoc + targetOffset),
          behavior: 'smooth',
        });
      }
    },
    [reducedMotion],
  );

  // Sync when top navigation jumps to #dokter or #mahasiswa
  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash.slice(1);
      if (h === 'dokter') jumpTo(0, 0, false);
      else if (h === 'mahasiswa') jumpTo(1, 0, false);
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [jumpTo]);

  const globalIndex = activeFlow * 3 + activeStep;
  const handlePrev = () => {
    const next = (globalIndex + 5) % 6;
    jumpTo(next < 3 ? 0 : 1, next % 3);
  };
  const handleNext = () => {
    const next = (globalIndex + 1) % 6;
    jumpTo(next < 3 ? 0 : 1, next % 3);
  };

  const handleTabKeyDown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      jumpTo(activeFlow === 0 ? 1 : 0, 0);
    }
  };

  const currentFlow = FLOWS[activeFlow];
  const otherFlowIndex = activeFlow === 0 ? 1 : 0;
  const otherFlow = FLOWS[otherFlowIndex];

  return (
    <section
      className="lp-flow"
      ref={sectionRef}
      aria-label="Alur kolaborasi"
      data-active-flow={activeFlow}
    >
      <div className="lp-stage lp-stage3d" ref={stageRef}>
        <div className="lp-flow-head">
          <h2>Satu pemeriksaan, dua alur klinis</h2>

          <div
            className="lp-switcher"
            role="tablist"
            aria-label="Pilih alur klinis"
            data-active={activeFlow}
            onKeyDown={handleTabKeyDown}
          >
            <span className="lp-switcher-thumb" aria-hidden="true" />
            {FLOWS.map((flow, idx) => {
              const Icon = flow.Icon;
              const isSelected = activeFlow === idx;
              return (
                <button
                  key={flow.id}
                  type="button"
                  role="tab"
                  id={`lp-tab-${flow.id}`}
                  aria-selected={isSelected}
                  aria-controls={`lp-panel-${flow.id}`}
                  className={isSelected ? 'is-active' : undefined}
                  onClick={() => jumpTo(idx, 0)}
                >
                  <Icon size={16} strokeWidth={1.9} aria-hidden="true" />
                  <span>{flow.label}</span>
                  <small>{flow.kicker}</small>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lp-scene3d">
          <div
            className="lp-world3d"
            ref={worldRef}
            data-active-flow={activeFlow}
            data-active-step={activeStep}
          >
            {/* Architectural 3D depth floor */}
            <div className="lp-floor3d" aria-hidden="true" />

            {/* Shared 3D Origin Prism */}
            <div className="lp-origin3d-wrap">
              <div className="lp-origin3d">
                <span className="lp-origin3d-face">
                  <ScanLine size={16} strokeWidth={2} aria-hidden="true" />
                  <span>Pemeriksaan pasien</span>
                  <small>CBCT · 2D</small>
                </span>
                <span className="lp-origin3d-depth" aria-hidden="true" />
              </div>

              <svg
                className="lp-fork3d"
                viewBox="0 0 640 54"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {/* Structural base rails */}
                <path className="lp-fork-base" d="M320 0 C320 28 164 18 164 54" />
                <path className="lp-fork-base" d="M320 0 C320 28 476 18 476 54" />
                {/* Active illuminated branch */}
                <path
                  className={`lp-fork-active${activeFlow === 0 ? ' is-on' : ''}`}
                  d="M320 0 C320 28 164 18 164 54"
                  pathLength={100}
                />
                <path
                  className={`lp-fork-active${activeFlow === 1 ? ' is-on' : ''}`}
                  d="M320 0 C320 28 476 18 476 54"
                  pathLength={100}
                />
                <circle
                  className={`lp-fork-node${activeFlow === 0 ? ' is-on' : ''}`}
                  cx="164"
                  cy="51"
                  r="4"
                />
                <circle
                  className={`lp-fork-node${activeFlow === 1 ? ' is-on' : ''}`}
                  cx="476"
                  cy="51"
                  r="4"
                />
              </svg>
            </div>

            {/* Dual 3D Wing Decks */}
            <div className="lp-decks3d">
              {FLOWS.map((flow, flowIdx) => {
                const isFlowActive = activeFlow === flowIdx;
                const Icon = flow.Icon;
                return (
                  <div
                    key={flow.id}
                    id={`lp-panel-${flow.id}`}
                    role="tabpanel"
                    aria-labelledby={`lp-tab-${flow.id}`}
                    className={`lp-deck3d ${flowIdx === 0 ? 'is-left' : 'is-right'}${
                      isFlowActive ? ' is-front' : ' is-back'
                    }`}
                    onClick={!isFlowActive ? () => jumpTo(flowIdx, 0) : undefined}
                  >
                    <div className="lp-deck3d-header">
                      <span className="lp-deck3d-badge">
                        <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
                        <span>{flow.deckLabel}</span>
                      </span>
                      {!isFlowActive && (
                        <button
                          type="button"
                          className="lp-deck3d-focus-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            jumpTo(flowIdx, 0);
                          }}
                        >
                          Fokuskan alur
                          <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    <ol className="lp-slabs3d" aria-label={flow.label}>
                      {flow.steps.map((step, stepIdx) => {
                        const isStepActive = isFlowActive && activeStep === stepIdx;
                        const isReached = isFlowActive && stepIdx <= activeStep;
                        return (
                          <li
                            key={step.title}
                            className={`lp-slab3d-item${isStepActive ? ' is-current' : ''}${
                              isReached ? ' is-reached' : ''
                            }`}
                            style={{ '--step-index': stepIdx }}
                            aria-current={isStepActive ? 'step' : undefined}
                          >
                            {stepIdx > 0 && (
                              <div className="lp-conduit3d" aria-hidden="true">
                                <span className="lp-conduit3d-fill" />
                              </div>
                            )}
                            <button
                              type="button"
                              className="lp-slab3d"
                              onClick={(e) => {
                                e.stopPropagation();
                                jumpTo(flowIdx, stepIdx);
                              }}
                              aria-pressed={isStepActive}
                            >
                              <span className="lp-slab3d-chassis" aria-hidden="true" />
                              <span className="lp-slab3d-face">
                                <span className="lp-slab3d-top">
                                  <span className="lp-slab3d-num">{step.code}</span>
                                  <span className="lp-slab3d-meta">{step.meta}</span>
                                </span>
                                <strong className="lp-slab3d-title">{step.title}</strong>
                                <span className="lp-slab3d-caption">{step.caption}</span>
                                <StepArtifact kind={step.artifact} active={isStepActive} />
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Tactile Step Scrubber & Cross-Flow Switch */}
        <div className="lp-flow-bar">
          <div className="lp-flow-nav">
            <button
              type="button"
              className="lp-step-btn"
              onClick={handlePrev}
              aria-label="Langkah sebelumnya"
            >
              <ArrowLeft size={16} strokeWidth={2} />
            </button>

            <div className="lp-step-dots" role="group" aria-label={`Langkah ${currentFlow.label}`}>
              {currentFlow.steps.map((step, idx) => (
                <button
                  key={step.code}
                  type="button"
                  className={idx === activeStep ? 'is-current' : idx < activeStep ? 'is-done' : undefined}
                  onClick={() => jumpTo(activeFlow, idx)}
                  aria-current={idx === activeStep ? 'step' : undefined}
                >
                  <span>{step.code}</span>
                  <em>{step.title}</em>
                </button>
              ))}
            </div>

            <button
              type="button"
              className="lp-step-btn"
              onClick={handleNext}
              aria-label="Langkah berikutnya"
            >
              <ArrowRight size={16} strokeWidth={2} />
            </button>
          </div>

          <button
            type="button"
            className="lp-flow-swap"
            onClick={() => jumpTo(otherFlowIndex, 0)}
          >
            {otherFlowIndex === 0 && <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />}
            <span>Beralih ke {otherFlow.label}</span>
            {otherFlowIndex === 1 && <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />}
          </button>
        </div>
      </div>

      <span className="lp-anchor" id="dokter" />
      <span className="lp-anchor" id="mahasiswa" />
    </section>
  );
}
