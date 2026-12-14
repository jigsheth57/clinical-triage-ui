import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import {
  Activity, AlertTriangle, BookOpen, CheckCircle2, ChevronRight, ClipboardCopy, Check,
  ClipboardList, Clock, HeartPulse, Loader2, Pill, ShieldAlert, ShieldCheck, Stethoscope, XCircle,
} from 'lucide-react'

const SAMPLE_CASES = [
  { label: 'Pharyngitis · Amoxicillin', patientId: 'P101', diagnosis: 'Acute Bacterial Pharyngitis', proposedPrescription: 'Amoxicillin 500mg TID' },
  { label: 'Pharyngitis · Azithromycin', patientId: 'P101', diagnosis: 'Acute Bacterial Pharyngitis', proposedPrescription: 'Azithromycin 500mg daily x 3 days' },
]

const PIPELINE = [
  { icon: Stethoscope, title: 'Triage orchestrator', detail: 'Plans the case review' },
  { icon: Pill, title: 'Pharmacist agent', detail: 'Reviews the proposed therapy (A2A)' },
  { icon: HeartPulse, title: 'EHR lookup', detail: 'Allergies, conditions, medications (MCP)' },
]

/**
 * The LLM sometimes returns a markdown table collapsed onto one line ("| a | b | |---|---| | c | d |"),
 * which renders as raw pipes. Put each row on its own line and make sure the table is preceded by a blank line.
 */
function normalizeMarkdown(text) {
  return text
    .split('\n')
    .map((line) => {
      let trimmed = line.trim()
      // Title and collapsed table on the same line: "Summary | Item | Details | |---|---| | a | b |"
      const firstPipe = trimmed.indexOf('|')
      if (firstPipe > 0 && /\|\s*:?-{3,}/.test(trimmed)) {
        trimmed = `${trimmed.slice(0, firstPipe).trimEnd()}\n\n${trimmed.slice(firstPipe)}`
        return trimmed.split('\n').map((l) => (l.startsWith('|') ? l.replace(/\|\s+\|/g, '|\n|') : l)).join('\n')
      }
      if (!trimmed.startsWith('|') || !/\|\s+\|/.test(trimmed)) return line
      return trimmed.replace(/\|\s+\|/g, '|\n|')
    })
    .join('\n')
    .replace(/([^\n|][^\n]*)\n(\|[^\n]*\|\s*\n\|\s*-)/g, '$1\n\n$2')
}

const splitRow = (line) =>
  line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())

const isSeparator = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes('-')

/** Split markdown into plain-markdown chunks and parsed tables (react-markdown has no table support without remark-gfm). */
function parseBlocks(text) {
  const lines = text.split('\n')
  const blocks = []
  let buf = []
  const flush = () => { if (buf.length) { blocks.push({ type: 'md', text: buf.join('\n') }); buf = [] } }
  for (let i = 0; i < lines.length; i++) {
    const startsTable = lines[i].trim().startsWith('|') && i + 1 < lines.length && isSeparator(lines[i + 1])
    if (!startsTable) { buf.push(lines[i]); continue }
    flush()
    const header = splitRow(lines[i])
    const rows = []
    i += 2
    while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(splitRow(lines[i])); i++ }
    i--
    blocks.push({ type: 'table', header, rows })
  }
  flush()
  return blocks
}

const Inline = ({ children }) => (
  <ReactMarkdown components={{ p: ({ children: c }) => <>{c}</> }}>{children}</ReactMarkdown>
)

function RichResult({ text }) {
  return parseBlocks(text).map((b, i) =>
    b.type === 'table' ? (
      <div key={i} className="my-4 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>{b.header.map((h, j) => <th key={j} className="px-4 py-2.5"><Inline>{h}</Inline></th>)}</tr>
          </thead>
          <tbody>
            {b.rows.map((r, ri) => (
              <tr key={ri} className="border-t border-slate-200 align-top">
                {r.map((c, ci) => (
                  <td key={ci} className={ci === 0 ? 'w-1/4 px-4 py-3 font-medium text-slate-600' : 'px-4 py-3 text-slate-800'}>
                    <Inline>{c}</Inline>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <ReactMarkdown key={i}>{b.text}</ReactMarkdown>
    ))
}

/**
 * Derive a verdict from the agent narrative. The agents return free text, so be conservative:
 * prefer the explicit "clearance" statement, and fall back to "review" instead of guessing "cleared".
 */
function deriveVerdict(text) {
  const t = text.toLowerCase()
  const clearance = t.match(/clearance[^\n]*/)?.[0] ?? ''
  const scope = clearance || t
  if (/\b(reject|rejected|not cleared|not safe|unsafe|contraindicated|do not (give|prescribe|administer))\b/.test(scope)) return 'rejected'
  if (/\b(approved|cleared|safe to (prescribe|proceed|administer))\b/.test(scope) && !/\bnot (approved|cleared)\b/.test(scope)) return 'cleared'
  if (/\b(reject|rejected|contraindicated)\b/.test(t)) return 'rejected'
  return 'review'
}

const VERDICTS = {
  rejected: {
    icon: ShieldAlert, title: 'Not cleared — contraindication flagged',
    sub: 'The pharmacist agent advises against the proposed therapy. Review the rationale and alternatives below.',
    box: 'border-rose-200 bg-rose-50 text-rose-900', iconColor: 'text-rose-600',
  },
  cleared: {
    icon: ShieldCheck, title: 'Cleared — no contraindication found',
    sub: 'No allergy or interaction conflicts were identified in the available record.',
    box: 'border-emerald-200 bg-emerald-50 text-emerald-900', iconColor: 'text-emerald-600',
  },
  review: {
    icon: AlertTriangle, title: 'Clinician review required',
    sub: 'The assessment did not contain a clear clearance statement. Read the full narrative below.',
    box: 'border-amber-200 bg-amber-50 text-amber-900', iconColor: 'text-amber-600',
  },
}

const FIELD = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 shadow-sm transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/30'

function Field({ id, label, hint, ...props }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">{label}</label>
      <input id={id} name={id} className={FIELD} required {...props} />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  )
}

function useElapsed(active) {
  const [s, setS] = useState(0)
  useEffect(() => {
    if (!active) return undefined
    const start = Date.now()
    const id = setInterval(() => setS(Math.floor((Date.now() - start) / 1000)), 500)
    return () => { clearInterval(id); setS(0) }
  }, [active])
  return s
}

export default function App() {
  const [formData, setFormData] = useState({
    patientId: 'P101',
    diagnosis: 'Acute Bacterial Pharyngitis',
    proposedPrescription: 'Amoxicillin 500mg TID',
  })
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState(null)
  const [submitted, setSubmitted] = useState(null)
  const [error, setError] = useState(null)
  const [history, setHistory] = useState([])
  const [copied, setCopied] = useState(false)
  const resultRef = useRef(null)
  const elapsed = useElapsed(loading)

  const handleInputChange = (e) => {
    const { name, value } = e.target
    setFormData((prev) => ({ ...prev, [name]: value }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const snapshot = { ...formData }
    setLoading(true)
    setError(null)
    setResult(null)
    setSubmitted(snapshot)

    try {
      // Evaluations can outlast the platform's 60s HTTP limit, so submit a job and poll for the result.
      const submit = await fetch('/api/triage/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot),
      })
      if (!submit.ok) throw new Error(`The triage service responded with status ${submit.status}`)
      const { jobId } = await submit.json()

      const deadline = Date.now() + 5 * 60 * 1000
      let text = null
      while (text === null) {
        if (Date.now() > deadline) throw new Error('The evaluation is taking longer than expected')
        await new Promise((r) => setTimeout(r, 2000))
        const poll = await fetch(`/api/triage/jobs/${jobId}`)
        if (!poll.ok) throw new Error(`The triage service responded with status ${poll.status}`)
        const job = await poll.json()
        if (job.status === 'COMPLETED') text = job.result
        else if (job.status === 'FAILED') throw new Error(job.error || 'The evaluation failed')
      }
      text = normalizeMarkdown(text)
      setResult(text)
      setHistory((h) => [{ id: Date.now(), at: new Date(), snapshot, text, verdict: deriveVerdict(text) }, ...h].slice(0, 8))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if ((result || error) && resultRef.current) resultRef.current.focus({ preventScroll: false })
  }, [result, error])

  const openHistory = (h) => {
    setFormData(h.snapshot)
    setSubmitted(h.snapshot)
    setResult(h.text)
    setError(null)
  }

  const copyResult = async () => {
    await navigator.clipboard.writeText(result)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const verdict = result ? VERDICTS[deriveVerdict(result)] : null

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {/* Top bar */}
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-6 py-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="leading-tight">
            <h1 className="text-base font-semibold tracking-tight text-slate-900">Clinical Triage &amp; Safety</h1>
            <p className="text-xs text-slate-500">Multi-agent prescription safety review</p>
          </div>
          <nav className="ml-auto flex items-center gap-4 text-sm">
            <span className="hidden items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Secure session
            </span>
            <a href="/architecture.html" target="_blank" rel="noopener"
               className="inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-teal-700">
              <BookOpen className="h-4 w-4" aria-hidden="true" /> Architecture
            </a>
            <a href="/deployment-guide.html" target="_blank" rel="noopener"
               className="inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-teal-700">
              <ClipboardList className="h-4 w-4" aria-hidden="true" /> Deployment guide
            </a>
          </nav>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl gap-6 px-6 py-6 lg:grid-cols-[22rem_1fr]">
        {/* Left rail */}
        <aside className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="case-heading">
            <h2 id="case-heading" className="mb-4 flex items-center text-sm font-semibold text-slate-900">
              <Pill className="mr-2 h-4 w-4 text-teal-700" aria-hidden="true" /> Case details
            </h2>

            <div className="mb-4 flex flex-wrap gap-1.5" aria-label="Sample cases">
              {SAMPLE_CASES.map((c) => (
                <button key={c.label} type="button"
                        onClick={() => setFormData({ patientId: c.patientId, diagnosis: c.diagnosis, proposedPrescription: c.proposedPrescription })}
                        className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-teal-600 hover:text-teal-700">
                  {c.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <Field id="patientId" label="Patient ID" hint="e.g. P101 – P120" value={formData.patientId} onChange={handleInputChange} autoComplete="off" />
              <Field id="diagnosis" label="Diagnosis" value={formData.diagnosis} onChange={handleInputChange} autoComplete="off" />
              <Field id="proposedPrescription" label="Proposed prescription" hint="Drug, dose and frequency" value={formData.proposedPrescription} onChange={handleInputChange} autoComplete="off" />
              <button type="submit" disabled={loading}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">
                {loading
                  ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Evaluating…</>
                  : <>Run safety evaluation <ChevronRight className="h-4 w-4" aria-hidden="true" /></>}
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="history-heading">
            <h2 id="history-heading" className="mb-3 flex items-center text-sm font-semibold text-slate-900">
              <Clock className="mr-2 h-4 w-4 text-teal-700" aria-hidden="true" /> Recent reviews
            </h2>
            {history.length === 0 ? (
              <p className="text-sm text-slate-500">Evaluations from this session will appear here.</p>
            ) : (
              <ul className="-mx-2 space-y-1">
                {history.map((h) => {
                  const v = VERDICTS[h.verdict]
                  return (
                    <li key={h.id}>
                      <button type="button" onClick={() => openHistory(h)}
                              className="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-slate-50">
                        <v.icon className={`mt-0.5 h-4 w-4 shrink-0 ${v.iconColor}`} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-slate-800">{h.snapshot.proposedPrescription}</span>
                          <span className="block truncate text-xs text-slate-500">
                            {h.snapshot.patientId} · {h.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </aside>

        {/* Assessment */}
        <section className="flex min-h-[32rem] flex-col rounded-2xl border border-slate-200 bg-white shadow-sm" aria-labelledby="result-heading">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
            <h2 id="result-heading" className="text-sm font-semibold text-slate-900">Safety assessment</h2>
            {result && (
              <button type="button" onClick={copyResult}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-teal-600 hover:text-teal-700">
                {copied
                  ? <><Check className="h-3.5 w-3.5" aria-hidden="true" /> Copied</>
                  : <><ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" /> Copy summary</>}
              </button>
            )}
          </div>

          <div ref={resultRef} tabIndex={-1} aria-live="polite" className="flex-1 p-6 focus:outline-none">
            {submitted && (loading || result) && (
              <dl className="mb-5 grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-3">
                <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Patient</dt><dd className="mt-0.5 font-medium text-slate-900">{submitted.patientId}</dd></div>
                <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Diagnosis</dt><dd className="mt-0.5 font-medium text-slate-900">{submitted.diagnosis}</dd></div>
                <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Proposed Rx</dt><dd className="mt-0.5 font-medium text-slate-900">{submitted.proposedPrescription}</dd></div>
              </dl>
            )}

            {loading && (
              <div className="py-4">
                <div className="mb-5 flex items-center gap-3 text-sm text-slate-600">
                  <Loader2 className="h-5 w-5 animate-spin text-teal-700" aria-hidden="true" />
                  <span>Agents are reviewing this case…</span>
                  <span className="ml-auto text-xs tabular-nums text-slate-400">{elapsed}s</span>
                </div>
                <ol className="space-y-3">
                  {PIPELINE.map((p) => (
                    <li key={p.title} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-50 text-teal-700"><p.icon className="h-5 w-5" aria-hidden="true" /></span>
                      <span className="flex-1">
                        <span className="block text-sm font-medium text-slate-800">{p.title}</span>
                        <span className="block text-xs text-slate-500">{p.detail}</span>
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="mt-4 text-xs text-slate-400">This usually takes 10–90 seconds.</p>
              </div>
            )}

            {error && !loading && (
              <div role="alert" className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-900">
                <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
                <div className="text-sm">
                  <p className="font-semibold">The evaluation could not be completed</p>
                  <p className="mt-1">{error}. Please retry; if it continues, contact the platform team.</p>
                </div>
              </div>
            )}

            {!loading && !error && !result && (
              <div className="flex h-72 flex-col items-center justify-center text-center text-slate-500">
                <ShieldCheck className="mb-3 h-12 w-12 text-slate-300" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-700">No evaluation yet</p>
                <p className="mt-1 max-w-sm text-sm">Enter the case details and run a safety evaluation. The pharmacist agent checks the proposed therapy against the patient&apos;s allergies, conditions and current medications.</p>
              </div>
            )}

            {!loading && result && verdict && (
              <div>
                <div className={`mb-6 flex items-start gap-3 rounded-xl border p-4 ${verdict.box}`}>
                  <verdict.icon className={`mt-0.5 h-6 w-6 shrink-0 ${verdict.iconColor}`} aria-hidden="true" />
                  <div>
                    <p className="font-semibold">{verdict.title}</p>
                    <p className="mt-0.5 text-sm opacity-90">{verdict.sub}</p>
                  </div>
                </div>
                <div className="md"><RichResult text={result} /></div>
              </div>
            )}
          </div>

          <footer className="border-t border-slate-100 px-6 py-3 text-xs text-slate-500">
            <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            AI-assisted decision support. It does not replace clinical judgment — verify against the patient record before prescribing.
          </footer>
        </section>
      </main>
    </div>
  )
}
