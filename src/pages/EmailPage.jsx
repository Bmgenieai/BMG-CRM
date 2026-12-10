import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Mail, RefreshCw, Send, X } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { SourceBadge, fmtInTz, parseUtcDate } from '../components/Badges.jsx';

const VALID_MERGE_TAGS = new Set([
  'name',
  'first_name',
  'firstName',
  'company',
  'company_name',
  'companyName',
  'country',
  'email',
  'source',
  'source_label',
  'sender_name',
  'sender_email',
]);

function findInvalidMergeTags(...texts) {
  const bad = new Set();
  const re = /\{\{\s*([^}]+?)\s*\}\}/g;
  for (const t of texts) {
    if (!t) continue;
    let m;
    while ((m = re.exec(String(t))) !== null) {
      const key = m[1].trim();
      if (!VALID_MERGE_TAGS.has(key)) bad.add(`{{${key}}}`);
    }
  }
  return [...bad];
}

function fmtTimeOnlyInTz(iso, timeZone = 'Asia/Karachi') {
  const d = parseUtcDate(iso);
  if (!d) return '';
  try {
    return d.toLocaleTimeString(undefined, {
      timeZone: timeZone || 'Asia/Karachi',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

function fmtScheduleRange(startIso, endIso, timeZone) {
  const tz = timeZone || 'Asia/Karachi';
  const startLabel = fmtInTz(startIso, tz);
  if (!endIso || endIso === startIso) return startLabel;
  const startTime = fmtTimeOnlyInTz(startIso, tz);
  const endTime = fmtTimeOnlyInTz(endIso, tz);
  if (!endTime || endTime === startTime) return startLabel;
  return `${startLabel} – ${endTime}`;
}

export default function EmailPage() {
  const { can } = useAuth();
  const canBulk = can('email:bulk_send');

  const [status, setStatus] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [templateId, setTemplateId] = useState('');
  const [subject, setSubject] = useState('');
  const [htmlContent, setHtmlContent] = useState('');
  const [textContent, setTextContent] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [scheduledBatches, setScheduledBatches] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [emailAccountId, setEmailAccountId] = useState('');
  const [recipientsModal, setRecipientsModal] = useState(null);
  const [templateName, setTemplateName] = useState('');
  const [showTemplateSave, setShowTemplateSave] = useState(false);
  const [tplBusy, setTplBusy] = useState(false);
  const [toInput, setToInput] = useState('');
  const [toLead, setToLead] = useState(null);
  const [toSuggestions, setToSuggestions] = useState([]);
  const [toOpen, setToOpen] = useState(false);
  const [toLoading, setToLoading] = useState(false);
  const toRef = useRef(null);

  const directToEmail = (toLead?.email || toInput).trim();
  const hasDirectRecipient = Boolean(directToEmail);
  const isValidDirectEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(directToEmail);

  const invalidTags = useMemo(
    () => findInvalidMergeTags(subject, htmlContent, textContent),
    [subject, htmlContent, textContent],
  );

  const load = async () => {
    setError('');
    try {
      const [st, tpl, acc] = await Promise.all([
        api('/email/status'),
        api('/email/templates'),
        api('/email/accounts').catch(() => ({ accounts: [] })),
      ]);
      setStatus(st);
      setTemplates(tpl.templates || []);
      const activeAccounts = (acc.accounts || []).filter((a) => a.is_active);
      setAccounts(activeAccounts);
      if (!emailAccountId) {
        const def = activeAccounts.find((a) => a.is_default) || activeAccounts[0];
        if (def) setEmailAccountId(def.id);
      }
      if (canBulk) {
        try {
          const sched = await api('/email/scheduled?status=pending');
          setScheduledBatches(sched.batches || []);
        } catch {
          setScheduledBatches([]);
        }
      }
    } catch (e) {
      setError(e.message);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    const onDocMouseDown = (e) => {
      if (toRef.current && !toRef.current.contains(e.target)) {
        setToOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  useEffect(() => {
    if (!toOpen || toLead) return;
    let cancelled = false;
    const q = toInput.trim();
    const timer = setTimeout(async () => {
      setToLoading(true);
      try {
        const res = await api(`/email/recipients?q=${encodeURIComponent(q)}&limit=15`);
        if (!cancelled) setToSuggestions(res.recipients || []);
      } catch {
        if (!cancelled) setToSuggestions([]);
      } finally {
        if (!cancelled) setToLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [toOpen, toInput, toLead]);

  const applyTemplate = (id) => {
    setTemplateId(id);
    const tpl = templates.find((t) => t.id === id);
    if (!tpl) {
      setTemplateName('');
      return;
    }
    setTemplateName(tpl.name || tpl.label || '');
    setSubject(tpl.subject || '');
    setHtmlContent(tpl.htmlContent || '');
    setTextContent(tpl.textContent || '');
  };

  const saveTemplate = async (asNew = false) => {
    const name = templateName.trim();
    if (!name) {
      setError('Enter a template name');
      return;
    }
    if (!subject.trim()) {
      setError('Enter a subject before saving the template');
      return;
    }
    if (!htmlContent.trim() && !textContent.trim()) {
      setError('Enter an email body before saving the template');
      return;
    }
    setTplBusy(true);
    setError('');
    setMessage('');
    try {
      let res;
      if (!asNew && templateId) {
        res = await api(`/email/templates/${templateId}`, {
          method: 'PATCH',
          body: { name, subject, htmlContent, textContent },
        });
        setMessage(`Updated template "${res.template?.name || name}"`);
      } else {
        res = await api('/email/templates', {
          method: 'POST',
          body: { name, subject, htmlContent, textContent },
        });
        if (res.template?.id) setTemplateId(res.template.id);
        setMessage(`Saved new template "${res.template?.name || name}"`);
      }
      setShowTemplateSave(false);
      await load();
    } catch (e) {
      setError(e.message || 'Failed to save template');
    } finally {
      setTplBusy(false);
    }
  };

  const deleteCurrentTemplate = async () => {
    if (!templateId) return;
    const tpl = templates.find((t) => t.id === templateId);
    if (!window.confirm(`Delete template "${tpl?.label || tpl?.name || templateId}"?`)) return;
    setTplBusy(true);
    setError('');
    try {
      await api(`/email/templates/${templateId}`, { method: 'DELETE' });
      setTemplateId('');
      setTemplateName('');
      setMessage('Template deleted');
      await load();
    } catch (e) {
      setError(e.message || 'Failed to delete template');
    } finally {
      setTplBusy(false);
    }
  };

  const runPreview = async () => {
    const isDirectTo = hasDirectRecipient && !toLead?.id;
    const leadId = toLead?.id;
    if (!leadId && !isDirectTo) {
      setError('Enter a recipient email address or select a CRM lead in To before previewing');
      return;
    }
    if (!emailAccountId) {
      setError('Select a From account (email) before preview');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await api('/email/preview', {
        method: 'POST',
        body: {
          leadId: leadId || undefined,
          toEmail: isDirectTo ? directToEmail : undefined,
          templateId: templateId || undefined,
          subject,
          htmlContent,
          textContent,
          emailAccountId,
        },
      });
      setPreview(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const sendDirect = async () => {
    if (!directToEmail) {
      setError('Enter a recipient email address or select a CRM lead in To');
      return;
    }
    if (!isValidDirectEmail) {
      setError('Enter a valid recipient email address in To');
      return;
    }
    if (!emailAccountId) {
      setError('Select a From account (email) before sending');
      return;
    }
    if (!templateId && !subject.trim()) {
      setError('Enter a subject before sending');
      return;
    }
    if (!templateId && !htmlContent.trim() && !textContent.trim()) {
      setError('Enter an email body before sending');
      return;
    }
    if (
      invalidTags.length &&
      !window.confirm(
        `Warning: unknown merge tag(s) detected: ${invalidTags.join(', ')}. They will render blank. Send anyway?`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const data = await api('/email/send-direct', {
        method: 'POST',
        body: {
          toEmail: directToEmail,
          toName: toLead?.name || undefined,
          leadId: toLead?.id || undefined,
          templateId: templateId || undefined,
          subject,
          htmlContent,
          textContent,
          syncToBrevo: true,
          emailAccountId,
        },
      });
      setMessage(
        data.leadCreated
          ? `Sent email to ${data.toEmail} (added to CRM leads)`
          : `Sent email to ${data.toEmail}`,
      );
      setToInput('');
      setToLead(null);
      setToOpen(false);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancelBatch = async (batch) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const ids = (batch.recipients || []).map((r) => r.id).filter(Boolean);
      const data = ids.length
        ? await api('/email/scheduled/cancel', { method: 'POST', body: { ids } })
        : await api(`/email/scheduled/${batch.batchId}/cancel`, { method: 'POST' });
      setMessage(`Cancelled ${data.cancelled} scheduled email(s)`);
      setRecipientsModal(null);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h1 className="page-title">Cold email</h1>

      {error ? <div className="login-error">{error}</div> : null}
      {message ? <div className="card" style={{ borderColor: 'var(--success)', color: 'var(--success)', marginBottom: '1rem' }}>{message}</div> : null}

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Mail size={18} /> Compose
          </h3>

          <div className="field">
            <label className="label">From</label>
            <select
              className="select"
              value={emailAccountId}
              onChange={(e) => setEmailAccountId(e.target.value)}
              required
            >
              <option value="" disabled>
                {accounts.length ? 'Select email account…' : 'No Brevo accounts — add one under Brevo accounts'}
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} · {a.email}
                </option>
              ))}
            </select>
          </div>

          <div className="field" ref={toRef} style={{ position: 'relative' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, gap: 8 }}>
              <label className="label" style={{ margin: 0 }}>To</label>
              {toLead ? (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: '0.75rem',
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'var(--brand-soft)',
                    color: 'var(--brand)',
                    fontWeight: 600,
                    maxWidth: '75%',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    CRM lead: {toLead.name}
                  </span>
                  <button
                    type="button"
                    aria-label="Clear recipient"
                    onClick={() => {
                      setToLead(null);
                      setToInput('');
                      setToOpen(false);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      cursor: 'pointer',
                      color: 'inherit',
                      display: 'inline-flex',
                      alignItems: 'center',
                    }}
                  >
                    <X size={13} />
                  </button>
                </span>
              ) : toInput.trim() ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                  onClick={() => {
                    setToInput('');
                    setToLead(null);
                    setToOpen(false);
                  }}
                >
                  Clear
                </button>
              ) : (
                <span style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                  Enter email or search CRM lead
                </span>
              )}
            </div>
            <input
              type="text"
              className="input"
              placeholder="Enter email address or search existing CRM lead…"
              value={toInput}
              autoComplete="off"
              onFocus={() => setToOpen(true)}
              onChange={(e) => {
                const val = e.target.value;
                setToInput(val);
                if (toLead && val.trim().toLowerCase() !== String(toLead.email || '').trim().toLowerCase()) {
                  setToLead(null);
                }
                setToOpen(true);
              }}
            />
            {toOpen && !toLead ? (
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: '100%',
                  marginTop: 4,
                  zIndex: 30,
                  background: 'var(--card, #fff)',
                  border: '1px solid var(--border, #e2e8f0)',
                  borderRadius: 8,
                  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
                  maxHeight: 240,
                  overflowY: 'auto',
                }}
              >
                {isValidDirectEmail &&
                !toSuggestions.some(
                  (r) => String(r.email || '').trim().toLowerCase() === directToEmail.toLowerCase(),
                ) ? (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setToLead(null);
                      setToInput(directToEmail);
                      setToOpen(false);
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px 10px',
                      border: 'none',
                      borderBottom: '1px solid var(--border, #e2e8f0)',
                      background: 'var(--brand-soft)',
                      cursor: 'pointer',
                      fontSize: '0.84rem',
                      color: 'var(--text, #0f172a)',
                    }}
                  >
                    <strong>Send directly to:</strong> {directToEmail}
                  </button>
                ) : null}
                {toLoading && !toSuggestions.length ? (
                  <div style={{ padding: '10px', fontSize: '0.82rem', color: 'var(--muted)' }}>
                    Searching CRM leads…
                  </div>
                ) : toSuggestions.length ? (
                  toSuggestions.map((lead) => (
                    <button
                      key={lead.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setToLead(lead);
                        setToInput(lead.email || '');
                        setToOpen(false);
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '8px 10px',
                        border: 'none',
                        borderBottom: '1px solid var(--border, #f1f5f9)',
                        background: 'transparent',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text, #0f172a)' }}>
                          {lead.name || lead.email}
                          {lead.company && lead.company !== lead.name ? (
                            <span style={{ fontWeight: 400, color: 'var(--muted)' }}> · {lead.company}</span>
                          ) : null}
                        </div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {lead.email}
                        </div>
                      </div>
                      <SourceBadge source={lead.source} />
                    </button>
                  ))
                ) : (
                  <div style={{ padding: '10px', fontSize: '0.82rem', color: 'var(--muted)' }}>
                    {toInput.trim()
                      ? 'No matching CRM lead — type a full email address to send directly'
                      : 'Start typing a name or email address…'}
                  </div>
                )}
              </div>
            ) : null}
          </div>

          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <label className="label" style={{ margin: 0 }}>Template</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowTemplateSave((v) => !v)}
                >
                  {showTemplateSave ? 'Close template editor' : templateId ? 'Edit / Save template' : 'Save as template'}
                </button>
                {templateId ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--danger, #dc2626)' }}
                    disabled={tplBusy}
                    onClick={deleteCurrentTemplate}
                  >
                    Delete
                  </button>
                ) : null}
              </div>
            </div>
            <select
              className="select"
              value={templateId}
              onChange={(e) => applyTemplate(e.target.value)}
            >
              <option value="">Custom / pick template…</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label || t.name}
                </option>
              ))}
            </select>
            {showTemplateSave ? (
              <div
                style={{
                  marginTop: 8,
                  padding: '0.65rem',
                  borderRadius: 8,
                  background: 'var(--brand-soft)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 8,
                  alignItems: 'center',
                }}
              >
                <input
                  className="input"
                  placeholder="Template name…"
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  style={{ flex: '1 1 180px' }}
                />
                {templateId ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={tplBusy}
                    onClick={() => saveTemplate(false)}
                  >
                    Update template
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={tplBusy}
                  onClick={() => saveTemplate(true)}
                >
                  Save as new
                </button>
              </div>
            ) : null}
          </div>

          {invalidTags.length ? (
            <div
              style={{
                marginBottom: '0.75rem',
                padding: '0.65rem 0.75rem',
                borderRadius: 8,
                border: '1px solid #f59e0b',
                background: 'rgba(245, 158, 11, 0.12)',
                color: '#92400e',
                fontSize: 13,
              }}
            >
              <strong>Misspelled merge tag(s):</strong> {invalidTags.join(', ')}
              <div style={{ fontSize: 12, marginTop: 4 }}>
                Valid tags: <code>{'{{first_name}}'}</code>, <code>{'{{name}}'}</code>, <code>{'{{company}}'}</code>,{' '}
                <code>{'{{country}}'}</code>, <code>{'{{email}}'}</code>, <code>{'{{sender_name}}'}</code>
              </div>
            </div>
          ) : null}

          <div className="field">
            <label className="label">Subject</label>
            <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>

          <div className="field">
            <label className="label">HTML body</label>
            <textarea
              className="textarea"
              rows={8}
              value={htmlContent}
              onChange={(e) => setHtmlContent(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="label">Plain text (fallback)</label>
            <textarea
              className="textarea"
              rows={5}
              value={textContent}
              onChange={(e) => setTextContent(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={runPreview}>
              Preview merge
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !status?.enabled}
              onClick={sendDirect}
            >
              <Send size={16} /> Send email
            </button>
          </div>

          {preview ? (
            <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'var(--brand-soft)', borderRadius: 8 }}>
              <strong>Preview subject:</strong> {preview.subject}
              <div
                style={{ marginTop: 8, fontSize: '0.9rem' }}
                dangerouslySetInnerHTML={{ __html: preview.htmlContent || '' }}
              />
            </div>
          ) : null}
        </div>

        {canBulk ? (
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
              <h3 style={{ margin: 0 }}>Upcoming scheduled sends</h3>
              <button type="button" className="btn btn-ghost" onClick={load}>
                <RefreshCw size={16} /> Refresh
              </button>
            </div>
            <p className="stat-hint" style={{ marginTop: 0 }}>
              Campaign sends: Mon–Fri, 9:00 AM–5:00 PM in each campaign’s audience timezone (at the
              preferred send time). Click a recipient count to see every lead.
            </p>
            {scheduledBatches.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>When (audience TZ)</th>
                      <th>Campaign</th>
                      <th>Step</th>
                      <th>Subject</th>
                      <th>Recipients</th>
                      <th>By</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {scheduledBatches.map((b) => (
                      <tr key={b.id || b.batchId}>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {fmtScheduleRange(b.scheduledAt, b.scheduledEndAt, b.timezone)}
                          <span className="stat-hint" style={{ display: 'block' }}>
                            {b.timezone
                              ? b.timezone.replace(/_/g, ' ').split('/').pop()
                              : 'PKT'}
                            {b.senderCount > 1 ? ` · ${b.senderCount} senders` : ''}
                          </span>
                        </td>
                        <td>{b.campaignName || '— (cold email)'}</td>
                        <td>
                          {b.stepLabel || '—'}
                          {b.emailType && b.emailType !== 'cold' ? (
                            <span className="stat-hint">
                              {' '}
                              · {b.emailType === 'new' ? 'first email' : 'follow-up'}
                            </span>
                          ) : null}
                          {b.variantKey ? (
                            <span className="stat-hint"> · var {b.variantKey}</span>
                          ) : null}
                        </td>
                        <td>{b.subject || b.templateId || '—'}</td>
                        <td>
                          <button
                            type="button"
                            className="table-num-btn"
                            onClick={() => setRecipientsModal(b)}
                            title="View all recipients"
                          >
                            {b.count}
                          </button>
                        </td>
                        <td>{b.scheduledByName || '—'}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={busy}
                            onClick={() => cancelBatch(b)}
                          >
                            Cancel
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty" style={{ margin: '1rem 0 0' }}>
                No upcoming scheduled sends.
              </p>
            )}
          </div>
        ) : null}
      </div>

      {recipientsModal ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => setRecipientsModal(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            zIndex: 80,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            className="card"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(820px, 100%)',
              maxHeight: '80vh',
              overflow: 'auto',
              margin: 0,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 12,
                alignItems: 'flex-start',
              }}
            >
              <div>
                <h3 style={{ marginTop: 0, marginBottom: 4 }}>
                  {recipientsModal.campaignName || 'Scheduled send'} ·{' '}
                  {recipientsModal.count} recipient
                  {recipientsModal.count === 1 ? '' : 's'}
                </h3>
                <p className="stat-hint" style={{ margin: 0 }}>
                  {recipientsModal.stepLabel || 'Cold email'}
                  {recipientsModal.emailType === 'follow-up'
                    ? ' · follow-up'
                    : recipientsModal.emailType === 'new'
                      ? ' · first email'
                      : ''}
                  {' · '}
                  {`${fmtScheduleRange(recipientsModal.scheduledAt, recipientsModal.scheduledEndAt, recipientsModal.timezone)} (${recipientsModal.timezone || 'PKT'})`}
                  {recipientsModal.senderCount > 1
                    ? ` · ${recipientsModal.senderCount} rotating senders`
                    : ''}
                </p>
                <p style={{ margin: '6px 0 0', fontWeight: 600 }}>
                  {recipientsModal.subject || recipientsModal.templateId || '—'}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setRecipientsModal(null)}
              >
                Close
              </button>
            </div>
            <div className="table-wrap" style={{ marginTop: 12 }}>
              <table>
                <thead>
                  <tr>
                    <th>Lead</th>
                    <th>Email</th>
                    <th>Scheduled</th>
                    <th>Sender</th>
                    <th>Variant</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(recipientsModal.recipients || []).length ? (
                    recipientsModal.recipients.map((r) => (
                      <tr key={r.id}>
                        <td>{r.leadName || '—'}</td>
                        <td>{r.leadEmail || '—'}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {r.scheduledAt
                            ? fmtTimeOnlyInTz(r.scheduledAt, recipientsModal.timezone || 'Asia/Karachi') ||
                              fmtInTz(r.scheduledAt, recipientsModal.timezone || 'Asia/Karachi')
                            : '—'}
                        </td>
                        <td>{r.senderEmail || '—'}</td>
                        <td>{r.variantKey || '—'}</td>
                        <td>{r.status}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="empty">
                        No recipients loaded.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {!status?.enabled ? (
        <div className="card" style={{ marginTop: '1rem' }}>
          <h3 style={{ marginTop: 0 }}>Setup checklist</h3>
          <ol style={{ margin: 0, paddingLeft: '1.25rem', color: 'var(--muted)' }}>
            <li>Brevo → SMTP &amp; API → create API key (<code>xkeysib-…</code>)</li>
            <li>Verify sender domain / email (e.g. magic.retouching@bmgenie.ai)</li>
            <li>On CRM API server <code>.env</code>: set <code>BREVO_ENABLED=true</code>, <code>BREVO_API_KEY</code>, <code>BREVO_LIST_ID=2</code></li>
            <li>Restart API: <code>pm2 restart bmg-crm-api</code></li>
          </ol>
        </div>
      ) : null}
    </div>
  );
}
