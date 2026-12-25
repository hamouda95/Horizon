import { confirmText } from '../../lib/confirm';
import { errorMessage } from '../../lib/errors';
import InfoTip from '../../components/InfoTip';
import { displayText } from '../../lib/text';
import { appLocale } from '../../lib/locale';
import { useEffect, useState } from 'react';
import { Download, FileText, Image, Trash2, Upload } from 'lucide-react';
import type { Tables } from '../../lib/database.types';
import { collectPages } from '../../lib/pagination';
import { supabase } from '../../lib/client';

// Documents partagés du foyer. Les fichiers sont dans un espace privé, accessible aux seuls membres.

type DocumentRow = Pick<
  Tables<'household_documents'>,
  | 'id'
  | 'file_name'
  | 'storage_path'
  | 'mime_type'
  | 'file_size_bytes'
  | 'document_type'
  | 'note'
  | 'created_at'
  | 'uploaded_by'
>;
const maxSize = 10 * 1024 * 1024;
const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} Ko`
    : `${(bytes / 1024 / 1024).toLocaleString(appLocale(), { maximumFractionDigits: 1 })} Mo`;

export default function HouseholdDocumentsPage({
  householdId,
  userId,
  refreshVersion,
}: {
  householdId: string;
  userId: string;
  refreshVersion: number;
}) {
  const [rows, setRows] = useState<DocumentRow[]>([]),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [file, setFile] = useState<File | null>(null),
    [type, setType] = useState<'receipt' | 'income' | 'household'>('receipt'),
    [note, setNote] = useState('');
  async function refresh() {
    if (!householdId) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await collectPages(async (after) => {
        let query = supabase
          .from('household_documents')
          .select(
            'id,file_name,storage_path,mime_type,file_size_bytes,document_type,note,created_at,uploaded_by',
          )
          .eq('household_id', householdId)
          .order('id', { ascending: true })
          .limit(500);
        if (after) query = query.gt('id', after);
        const { data: page, error: queryError } = await query;
        if (queryError) throw queryError;
        return (page || []) as DocumentRow[];
      });
      setRows(data.sort((a, b) => b.created_at.localeCompare(a.created_at)));
    } catch (e) {
      setError(errorMessage(e, 'Impossible de charger les documents.'));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, [householdId, refreshVersion]);
  async function upload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setError('');
    setNotice('');
    if (file.size <= 0 || file.size > maxSize) {
      setError('Le fichier doit peser moins de 10 Mo.');
      return;
    }
    if (!allowedTypes.includes(file.type)) {
      setError('Formats acceptés : PDF, JPEG, PNG et WEBP.');
      return;
    }
    setBusy(true);
    const safeName =
      file.name
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9._-]+/g, '_')
        .slice(-120) || 'document';
    const path = `${householdId}/${crypto.randomUUID()}/${safeName}`;
    try {
      const { error: uploadError } = await supabase.storage
        .from('household_documents')
        .upload(path, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;
      const { error: insertError } = await supabase.from('household_documents').insert({
        household_id: householdId,
        uploaded_by: userId,
        file_name: file.name.slice(0, 180),
        storage_path: path,
        mime_type: file.type,
        file_size_bytes: file.size,
        document_type: type,
        note: note.trim().slice(0, 180) || null,
      });
      if (insertError) {
        await supabase.storage.from('household_documents').remove([path]);
        throw insertError;
      }
      setFile(null);
      setNote('');
      const input = document.getElementById('household-document-file') as HTMLInputElement | null;
      if (input) input.value = '';
      setNotice('Document ajouté au coffre du foyer.');
      await refresh();
    } catch (e) {
      setError(errorMessage(e, 'Impossible d’ajouter le document.'));
    } finally {
      setBusy(false);
    }
  }
  async function download(row: DocumentRow) {
    setBusy(true);
    setError('');
    try {
      const { data, error: downloadError } = await supabase.storage
        .from('household_documents')
        .download(row.storage_path);
      if (downloadError) throw downloadError;
      const url = URL.createObjectURL(data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = row.file_name;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(errorMessage(e, 'Impossible de télécharger ce document.'));
    } finally {
      setBusy(false);
    }
  }
  async function remove(row: DocumentRow) {
    if (!confirmText(`Supprimer « ${row.file_name} » du coffre du foyer ?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { error: storageError } = await supabase.storage
        .from('household_documents')
        .remove([row.storage_path]);
      if (storageError) throw storageError;
      const { error: rowError } = await supabase.from('household_documents').delete().eq('id', row.id);
      if (rowError) throw rowError;
      setNotice('Document supprimé.');
      await refresh();
    } catch (e) {
      setError(errorMessage(e, 'Impossible de supprimer ce document.'));
    } finally {
      setBusy(false);
    }
  }
  const kindLabel = (value: string) =>
    value === 'receipt'
      ? 'Justificatif'
      : value === 'income'
        ? 'Justificatif de revenu'
        : 'Document du foyer';
  return (
    <div className="product-page">
      <div className="page-heading">
        <div>
          <h1>Documents du foyer</h1>
        </div>
      </div>
      <section className="card product-summary">
        <div>
          <small>Documents enregistrés</small>
          <strong>{rows.length}</strong>
          <p>Partagés avec les membres du foyer.</p>
        </div>
        <div>
          <small>Stockage protégé</small>
          <strong>10 Mo max.</strong>
          <p>Pdf, jpeg, png ou webp · 10 Mo max.</p>
        </div>
      </section>
      {error && (
        <div className="error" role="alert">
          {displayText(error)}
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          {displayText(notice)}
          <button onClick={() => setNotice('')} aria-label="Fermer">
            ×
          </button>
        </div>
      )}
      <section className="card product-panel">
        <div className="sectionhead">
          <div>
            <span className="overline">Coffre du foyer</span>
            <h2>Ajouter un document</h2>
          </div>
        </div>
        <form className="product-form document-form" onSubmit={upload}>
          <label className="wide-field">
            Fichier
            <input
              id="household-document-file"
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              required
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </label>
          <label>
            Type
            <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              <option value="receipt">Justificatif</option>
              <option value="income">Justificatif de revenu</option>
              <option value="household">Document du foyer</option>
            </select>
          </label>
          <label>
            Note <span className="optional">(facultative)</span>
            <input
              maxLength={180}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex. facture d’électricité de septembre"
            />
          </label>
          <button className="primary" disabled={busy || !file}>
            <Upload size={16} />
            {busy ? 'Envoi…' : 'Ajouter au coffre'}
          </button>
        </form>
        <InfoTip>Visibles par les membres de votre foyer uniquement, jamais publiés par lien.</InfoTip>
      </section>
      <section className="card product-panel">
        <div className="sectionhead">
          <div>
            <span className="overline">Archives</span>
            <h2>Documents partagés</h2>
          </div>
        </div>
        {loading ? (
          <p>Chargement des documents…</p>
        ) : rows.length === 0 ? (
          <p className="product-empty">Aucun document. Ajoutez une facture ou un justificatif.</p>
        ) : (
          <div className="product-list">
            {rows.map((row) => (
              <article className="product-row document-row" key={row.id}>
                <div className="document-icon">
                  {row.mime_type.startsWith('image/') ? <Image size={20} /> : <FileText size={20} />}
                </div>
                <div className="product-row-main">
                  <b>{row.file_name}</b>
                  <small>
                    {kindLabel(row.document_type)} · {formatSize(row.file_size_bytes)} ·{' '}
                    {new Date(row.created_at).toLocaleDateString(appLocale())}
                  </small>
                  {row.note && <small>{row.note}</small>}
                </div>
                <button
                  className="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => void download(row)}
                >
                  <Download size={15} /> Télécharger
                </button>
                <button
                  className="delete"
                  type="button"
                  disabled={busy}
                  aria-label={displayText(`Supprimer ${row.file_name}`)}
                  onClick={() => void remove(row)}
                >
                  <Trash2 size={16} />
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
