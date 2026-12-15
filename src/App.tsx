import { useEffect, useRef } from 'react';
import { OmbryEngine } from './ombry/engine';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const numbersRef = useRef<HTMLDivElement>(null);
  const projectRef = useRef<HTMLElement>(null);
  const projectColRef = useRef<HTMLDivElement>(null);
  const projectNoRef = useRef<HTMLSpanElement>(null);
  const projectTitleRef = useRef<HTMLSpanElement>(null);
  const factSeriesRef = useRef<HTMLSpanElement>(null);
  const factMoodRef = useRef<HTMLSpanElement>(null);
  const factShotRef = useRef<HTMLSpanElement>(null);
  const factWorkRef = useRef<HTMLSpanElement>(null);
  const note1Ref = useRef<HTMLSpanElement>(null);
  const note2Ref = useRef<HTMLSpanElement>(null);
  const note3Ref = useRef<HTMLSpanElement>(null);
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const thumbsRowRef = useRef<HTMLDivElement>(null);
  const thumb0Ref = useRef<HTMLButtonElement>(null);
  const thumb1Ref = useRef<HTMLButtonElement>(null);
  const thumb2Ref = useRef<HTMLButtonElement>(null);
  const thumb3Ref = useRef<HTMLButtonElement>(null);
  const wordmarkRef = useRef<HTMLHeadingElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const themeBtnRef = useRef<HTMLButtonElement>(null);
  const frontBtnRef = useRef<HTMLButtonElement>(null);
  const loadBtnRef = useRef<HTMLButtonElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  const captionCounterRef = useRef<HTMLSpanElement>(null);
  const captionTitleRef = useRef<HTMLSpanElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fallbackRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const engine = new OmbryEngine({
      canvas: canvasRef.current!,
      numbersLayer: numbersRef.current!,
      projectSection: projectRef.current!,
      projectCol: projectColRef.current!,
      projectNo: projectNoRef.current!,
      projectTitle: projectTitleRef.current!,
      factSeries: factSeriesRef.current!,
      factMood: factMoodRef.current!,
      factShot: factShotRef.current!,
      factWork: factWorkRef.current!,
      noteLine1: note1Ref.current!,
      noteLine2: note2Ref.current!,
      noteLine3: note3Ref.current!,
      backBtn: backBtnRef.current!,
      thumbsRow: thumbsRowRef.current!,
      thumbBtns: [
        thumb0Ref.current!,
        thumb1Ref.current!,
        thumb2Ref.current!,
        thumb3Ref.current!,
      ],
      wordmark: wordmarkRef.current!,
      controls: controlsRef.current!,
      themeBtn: themeBtnRef.current!,
      frontBtn: frontBtnRef.current!,
      loadBtn: loadBtnRef.current!,
      caption: captionRef.current!,
      captionCounter: captionCounterRef.current!,
      captionTitle: captionTitleRef.current!,
      fileInput: fileInputRef.current!,
      fallback: fallbackRef.current!,
    });

    engine.mount();
    return () => engine.destroy();
  }, []);

  return (
    <>
      {/* 1. Canvas */}
      <canvas
        ref={canvasRef}
        className="ombry-canvas"
        data-testid="ombry-canvas"
        tabIndex={0}
        aria-label="A ring of photographs. Left and right arrows turn it, up and down tilt it, Enter opens the front print."
      />

      {/* 2. Print numbers layer */}
      <div ref={numbersRef} className="ombry-numbers" aria-hidden="true" />

      {/* 3. Project section */}
      <section
        ref={projectRef}
        className="ombry-project"
        aria-label="Project details"
        inert
      >
        <div ref={projectColRef} className="ombry-project-col">
          <div className="ombry-project-heading">
            <span className="ombry-line-mask">
              <span ref={projectNoRef} className="ombry-line-inner ombry-project-no">
                NO 03 / 14
              </span>
            </span>
            <span className="ombry-line-mask">
              <span ref={projectTitleRef} className="ombry-line-inner ombry-project-title">
                Glass rain
              </span>
            </span>
          </div>

          <div className="ombry-project-facts">
            <span className="ombry-line-mask">
              <span className="ombry-line-inner ombry-fact-label">SERIES</span>
            </span>
            <span className="ombry-line-mask">
              <span ref={factSeriesRef} className="ombry-line-inner ombry-fact-value">
                Window rain
              </span>
            </span>

            <span className="ombry-line-mask">
              <span className="ombry-line-inner ombry-fact-label">MOOD</span>
            </span>
            <span className="ombry-line-mask">
              <span ref={factMoodRef} className="ombry-line-inner ombry-fact-value">
                Tailored
              </span>
            </span>

            <span className="ombry-line-mask">
              <span className="ombry-line-inner ombry-fact-label">SHOT</span>
            </span>
            <span className="ombry-line-mask">
              <span ref={factShotRef} className="ombry-line-inner ombry-fact-value">
                2024
              </span>
            </span>

            <span className="ombry-line-mask">
              <span className="ombry-line-inner ombry-fact-label">WORK</span>
            </span>
            <span className="ombry-line-mask">
              <span ref={factWorkRef} className="ombry-line-inner ombry-fact-value">
                Portraits and lighting
              </span>
            </span>
          </div>

          <div className="ombry-project-note">
            <span className="ombry-line-mask">
              <span ref={note1Ref} className="ombry-line-inner">
                Seen from the dry side of a window,
              </span>
            </span>
            <span className="ombry-line-mask">
              <span ref={note2Ref} className="ombry-line-inner">
                where every drop bends the city lights,
              </span>
            </span>
            <span className="ombry-line-mask">
              <span ref={note3Ref} className="ombry-line-inner">
                and the face is left half found.
              </span>
            </span>
          </div>
        </div>

        <div className="ombry-project-back-wrap">
          <span className="ombry-line-mask">
            <button
              ref={backBtnRef}
              type="button"
              className="ombry-line-inner ombry-project-back"
            >
              RETURN TO PRINTS
            </button>
          </span>
        </div>
      </section>

      {/* 4. Thumbnail row */}
      <div
        ref={thumbsRowRef}
        className="ombry-thumbs"
        role="group"
        aria-label="Adjacent prints"
        inert
      >
        <button ref={thumb0Ref} type="button" className="ombry-thumb is-wanted" />
        <button ref={thumb1Ref} type="button" className="ombry-thumb" />
        <button ref={thumb2Ref} type="button" className="ombry-thumb" />
        <button ref={thumb3Ref} type="button" className="ombry-thumb" />
      </div>

      {/* 5. Wordmark */}
      <h1 ref={wordmarkRef} className="ombry-wordmark">
        OMBRY
      </h1>

      {/* 6. Controls */}
      <div ref={controlsRef} className="ombry-controls">
        <button ref={themeBtnRef} type="button" className="ombry-ctrl-btn">
          DARK
        </button>
        <button ref={frontBtnRef} type="button" className="ombry-ctrl-btn">
          FRONT VIEW
        </button>
        <button ref={loadBtnRef} type="button" className="ombry-ctrl-btn">
          LOAD PHOTOS
        </button>
      </div>

      {/* 7. Caption */}
      <div ref={captionRef} className="ombry-caption" aria-live="polite">
        <span ref={captionCounterRef} className="ombry-caption-counter">
          03 / 14
        </span>
        <span className="ombry-caption-mask">
          <span ref={captionTitleRef} className="ombry-caption-title">
            Glass rain
          </span>
        </span>
      </div>

      {/* 8. Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="ombry-file-input"
      />

      {/* 9. Fallback paragraph */}
      <p ref={fallbackRef} className="ombry-fallback" hidden>
        These prints need WebGL2. Please open the page in a current browser.
      </p>
    </>
  );
}
