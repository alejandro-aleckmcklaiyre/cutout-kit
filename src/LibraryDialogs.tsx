import { liveQuery } from 'dexie'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { downloadBackup, readBackup } from './backup'
import { createFolder, listFolders, listProjects, renameProject, signIn, type Project, type ProjectDetails, type ProjectEdit } from './library'

function Dialog({ title, close, children, className = '' }: { title: string; close: () => void; children: ReactNode; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog className={`library-dialog ${className}`} ref={dialog} aria-labelledby="dialog-title"
    onCancel={(event) => { event.preventDefault(); close() }}>
    <header><h2 id="dialog-title">{title}</h2><button onClick={close}>Close</button></header>
    {children}
  </dialog>
}

type Session = Awaited<ReturnType<typeof signIn>>

export function AuthDialog({ limited, close, complete }: {
  limited: boolean; close: () => void; complete: (profile: Session) => void
}) {
  const [create, setCreate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  return <Dialog title={create ? 'Create a local profile' : 'Sign in'} close={() => { if (!busy) close() }}>
    {limited && <p>You’ve used 10 guest PNG exports. Sign in to keep exporting with your current edit.</p>}
    <p className="tool-help">This profile and its projects are stored in this browser.</p>
    <form className="library-form" onSubmit={async (event) => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      setBusy(true)
      setMessage('')
      try {
        complete(await signIn(String(data.get('email')), String(data.get('password')), create))
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Sign-in failed.')
      } finally {
        setBusy(false)
      }
    }}>
      <label>Email<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
      <label>Passphrase<input name="password" type="password" autoComplete={create ? 'new-password' : 'current-password'}
        required minLength={create ? 8 : undefined} maxLength={256} /></label>
      <button className="primary" type="submit" disabled={busy}>{create ? 'Create profile' : 'Sign in'}</button>
      <button type="button" className="secondary" disabled={busy} onClick={() => { setCreate(!create); setMessage('') }}>
        {create ? 'Use an existing profile' : 'Create a local profile'}
      </button>
      {message && <p className="status error" role="alert">{message}</p>}
    </form>
  </Dialog>
}

function DetailsFields({ details, collections }: { details: ProjectDetails; collections: string[] }) {
  return <>
    <label>Asset name<input name="name" required maxLength={120} defaultValue={details.name} /></label>
    <label>Collection folder (optional)
      <input name="collection" maxLength={80} defaultValue={details.collection} list="edit-project-folders" />
      <datalist id="edit-project-folders">{collections.map((name) => <option key={name} value={name} />)}</datalist>
    </label>
  </>
}

function readDetails(form: HTMLFormElement) {
  const data = new FormData(form)
  const name = String(data.get('name')).trim()
  if (!name) throw new Error('Enter an asset name.')
  return { name, collection: String(data.get('collection')).trim() }
}

export function SaveDialog({ details, close, save, owner, copy }: {
  details: ProjectDetails; close: () => void; save: (details: ProjectDetails) => Promise<void>
  owner: string; copy: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [projects, setProjects] = useState<Project[]>([])
  const [collection, setCollection] = useState(details.collection)
  const [folders, setFolders] = useState<string[]>([])
  const collections = collectionNames(projects, folders)
  useEffect(() => {
    const subscription = liveQuery(() => readLibrary(owner)).subscribe({
      next: ({ projects, folders }) => { setProjects(projects); setFolders(folders) },
      error: () => setMessage('Recent projects could not be loaded. You can still save this project.'),
    })
    return () => subscription.unsubscribe()
  }, [owner])

  return <Dialog title={copy ? 'Save a copy' : 'Save project'} className="save-project-dialog" close={() => { if (!busy) close() }}>
    <form className="library-form save-project-form" onSubmit={async (event) => {
      event.preventDefault()
      setBusy(true)
      setMessage('')
      try { await save(readDetails(event.currentTarget)) }
      catch (error) { setMessage(error instanceof Error ? error.message : 'The project could not be saved.') }
      finally { setBusy(false) }
    }}>
      <div className="save-project-fields">
        <label>Asset name<input name="name" required maxLength={120} defaultValue={details.name} /></label>
        <label><span>Collection folder <span className="optional-label">Optional</span></span>
          <input name="collection" maxLength={80} value={collection} onChange={(event) => setCollection(event.currentTarget.value)} list="project-collections" />
          <datalist id="project-collections">{collections.map((name) => <option key={name} value={name} />)}</datalist>
        </label>
      </div>
      {collections.length > 0 && <div className="folder-list" aria-label="Choose collection folder">
        {collections.map((name) => <button className="secondary" key={name} type="button" aria-pressed={collection === name}
          onClick={() => setCollection(name)}>{name}</button>)}
      </div>}
      {projects.length > 0 && <section className="save-recents" aria-label="Recent projects">
        <h3>Recently edited</h3>
        <ul>{projects.slice(0, 5).map((project) => <li key={project.id}>
          <ProjectPreview project={project} />
          <strong title={project.name}>{project.name}</strong>
          {project.collection && <button type="button" className="collection-chip" aria-pressed={collection === project.collection}
            title={`Save to ${project.collection}`} onClick={() => setCollection(project.collection)}>{project.collection}</button>}
        </li>)}</ul>
      </section>}
      <div className="save-project-footer">
        <span>Saved in this browser</span>
        <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : copy ? 'Save copy' : 'Save project'}</button>
      </div>
      {message && <p className="status error" role="alert">{message}</p>}
    </form>
  </Dialog>
}

function ProjectPreview({ project }: { project: Project }) {
  const [url, setUrl] = useState<string>()
  const image = project.thumbnail ?? project.original
  useEffect(() => {
    const next = URL.createObjectURL(image)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [image])
  return <div className="project-preview checkerboard">{url && <img src={url} alt="" loading="lazy" />}</div>
}

async function readLibrary(owner: string) {
  const [projects, folders] = await Promise.all([listProjects(owner), listFolders(owner)])
  return { projects, folders: folders.map(({ name }) => name) }
}

function collectionNames(projects: Project[], folders: string[]) {
  return [...new Set([...folders, ...projects.map((project) => project.collection).filter(Boolean)])]
    .sort((a, b) => a.localeCompare(b))
}

export function LibraryDialog({ owner, close, open, restore, detailsChanged, inline, dashboard }: {
  inline?: boolean; dashboard?: () => void;
  owner: string; close: () => void; open: (project: Project) => Promise<void>;
  restore: (edit: ProjectEdit & ProjectDetails) => Promise<void>;
  detailsChanged: (id: string, details: ProjectDetails) => void
}) {
  const [projects, setProjects] = useState<Project[]>()
  const [folders, setFolders] = useState<string[]>([])
  const [activeFolder, setActiveFolder] = useState<string>()
  const [newFolder, setNewFolder] = useState(false)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState({ text: '', error: false })
  const restoreFile = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const subscription = liveQuery(() => readLibrary(owner)).subscribe({
      next: ({ projects, folders }) => { setProjects(projects); setFolders(folders) },
      error: () => setNotice({ text: 'The library could not be loaded.', error: true }),
    })
    return () => subscription.unsubscribe()
  }, [owner])
  const collections = collectionNames(projects ?? [], folders)
  const visible = (projects ?? []).filter((project) => (activeFolder === undefined || project.collection === activeFolder) &&
    project.name.toLowerCase().includes(query.trim().toLowerCase()))

  async function perform(action: () => Promise<void>, success = '') {
    if (busy) return
    setBusy(true)
    setNotice({ text: '', error: false })
    try {
      await action()
      setNotice({ text: success, error: false })
    } catch (error) {
      setNotice({ text: error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'The operation failed. Check the project backup and try again.', error: true })
    } finally {
      setBusy(false)
    }
  }

  const content = <>
    {dashboard && <button className="secondary dashboard-link" onClick={dashboard}>Go to dashboard</button>}
    <section className="folder-section" aria-label="Collection folders">
      <div className="folder-heading"><h3>Collection folders</h3>
        <button className="secondary" disabled={busy} onClick={() => setNewFolder(!newFolder)}>{newFolder ? 'Cancel' : 'New folder'}</button>
      </div>
      {newFolder && <form className="folder-form" onSubmit={(event) => {
        event.preventDefault()
        const name = String(new FormData(event.currentTarget).get('folder') ?? '')
        void perform(async () => {
          setActiveFolder(await createFolder(owner, name))
          setQuery('')
          setNewFolder(false)
        }, 'Folder created.')
      }}>
        <label>Folder name<input name="folder" required maxLength={80} /></label>
        <button className="primary" disabled={busy}>Create folder</button>
      </form>}
      <div className="folder-list">
        <button className="secondary" aria-pressed={activeFolder === undefined} onClick={() => setActiveFolder(undefined)}>All projects</button>
        {collections.map((name) => <button key={name} className="secondary" aria-pressed={activeFolder === name}
          onClick={() => setActiveFolder(name)}>{name}<span>{(projects ?? []).filter((project) => project.collection === name).length}</span></button>)}
      </div>
    </section>
    <div className="library-toolbar">
      <label>Search by name<input type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} /></label>
      <button className="secondary" disabled={busy} onClick={() => restoreFile.current?.click()}>Restore backup</button>
      <input hidden ref={restoreFile} type="file" accept=".json,application/json" aria-label="Project backup file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void perform(async () => { await restore(await readBackup(file)); setQuery('') }, 'Backup restored.')
        }} />
    </div>
    {notice.text && <p className={notice.error ? 'status error' : 'status'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    <h3>{activeFolder ?? 'Recently edited'}</h3>
    {visible.length === 0 && <p className="tool-help">{!projects ? 'Loading projects…' : query ? 'No projects match this name.' : activeFolder ? 'This folder has no projects yet.' : 'No saved projects yet.'}</p>}
    <ul className="library-projects">
      {visible.map((project) => <li key={project.id}>
        <ProjectPreview project={project} />
        <div>
          <strong>{project.name}</strong>
          {project.collection && <p className="tool-help">{project.collection}</p>}
        </div>
        {editing === project.id
          ? <form className="library-form" onSubmit={(event) => {
            event.preventDefault()
            const form = event.currentTarget
            void perform(async () => {
              const details = readDetails(form)
              await renameProject(owner, project.id, details)
              detailsChanged(project.id, details)
              setEditing(undefined)
            }, 'Project details saved.')
          }}>
            <DetailsFields details={project} collections={collections} />
            <div className="library-buttons">
              <button className="primary" disabled={busy}>Save details</button>
              <button className="secondary" type="button" onClick={() => setEditing(undefined)}>Cancel</button>
            </div>
          </form>
          : <div className="library-buttons">
            <button className="secondary" disabled={busy} onClick={() => void perform(() => open(project))}>Open project</button>
            <button className="secondary" disabled={busy} onClick={() => setEditing(project.id)}>Edit details</button>
            <button className="secondary" disabled={busy} onClick={() => void perform(() => downloadBackup(project), 'Backup download ready.')}>Download backup</button>
          </div>}
      </li>)}
    </ul>
  </>
  return inline ? <section className="library-full">{content}</section> :
    <Dialog title="Saved in this browser" close={() => { if (!busy) close() }}>{content}</Dialog>
}

