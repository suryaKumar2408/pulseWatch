import { useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import api from '../lib/api';

function getErrorMessage(error) {
  return error.response?.data?.error?.message || 'Unable to send feedback. Please try again.';
}

export default function FeedbackButton() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const trimmedMessage = message.trim();
    if (!trimmedMessage) {
      setError('Enter your feedback before sending.');
      return;
    }

    setSending(true);
    setError('');
    try {
      await api.post('/api/v1/feedback', { message: trimmedMessage });
      setMessage('');
      setSent(true);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn btn-outline"
        onClick={() => {
          setSent(false);
          setError('');
          setOpen(true);
        }}
      >
        <MessageSquare size={15} aria-hidden="true" />
        Feedback
      </button>
      {open && (
        <div className="feedback-backdrop">
          <section
            className="feedback-dialog settings-section-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-title"
          >
            <header className="settings-section-header">
              <h2 id="feedback-title" className="card-title">Share feedback</h2>
              <button
                type="button"
                className="btn btn-outline"
                aria-label="Close feedback"
                onClick={() => setOpen(false)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </header>
            <div className="settings-section-body">
              {sent ? (
                <p role="status">Thanks for your feedback. We read every message.</p>
              ) : (
                <form onSubmit={submit}>
                  <label className="feedback-label" htmlFor="feedback-message">Your feedback</label>
                  <textarea
                    id="feedback-message"
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    maxLength={1000}
                    rows={5}
                    required
                  />
                  <div className="feedback-form-footer">
                    <span>{message.length}/1000</span>
                    <button type="submit" className="btn btn-primary" disabled={sending}>
                      <Send size={14} aria-hidden="true" />
                      {sending ? 'Sending…' : 'Send feedback'}
                    </button>
                  </div>
                  {error && <p role="alert">{error}</p>}
                </form>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
