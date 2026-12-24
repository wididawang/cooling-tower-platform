import {
  AlertTriangle,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  History,
  Image as ImageIcon,
  Info,
  Loader2,
  RefreshCw,
  Upload
} from 'lucide-react'
import { EmptyState, InfoCard, LoadingState, SecondaryButton } from '@renderer/components/v4'
import { formatBytes, formatDateTime } from '@renderer/utils/format'
import type { LibraryFile, LibraryFilePreview, LibraryFileVersion, LibraryFolderSummary } from '../types'
import { ParseStatusBadge, parseStatusLabel } from './FileListPanel'
import { fileTypeLabel, folderPathLabel, getFolderPath } from './libraryTree'

export interface FileDetailPanelProps {
  currentFolder: LibraryFolderSummary | null
  selectedFile: LibraryFile | null
  folders: LibraryFolderSummary[]
  preview: LibraryFilePreview | null
  previewLoading: boolean
  previewError: string | null
  versions: LibraryFileVersion[]
  versionsLoading: boolean
  onRetryParse: (file: LibraryFile) => void
  onAddVersion: (file: LibraryFile) => void
  onDownload: (file: LibraryFile) => void
  onOpenWithSystem: (file: LibraryFile) => void
  onLocateFile: (file: LibraryFile) => void
}

function DetailRow({ label, value, mono = false, title }: { label: string; value: string; mono?: boolean; title?: string }): JSX.Element {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line/70 py-2 last:border-b-0">
      <span className="w-[68px] shrink-0 text-[11.5px] text-tertiary">{label}</span>
      <span
        className={`min-w-0 flex-1 break-all text-right text-[12px] text-primary ${mono ? 'font-mono text-[11px]' : ''}`}
        title={title ?? value}
      >
        {value}
      </span>
    </div>
  )
}

function PreviewBody({
  file,
  preview,
  previewLoading,
  previewError,
  onRetryParse
}: {
  file: LibraryFile
  preview: LibraryFilePreview | null
  previewLoading: boolean
  previewError: string | null
  onRetryParse: (file: LibraryFile) => void
}): JSX.Element {
  if (previewLoading) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-line bg-surface2/30 px-3 py-4 text-[11.5px] text-tertiary">
        <Loader2 size={13} className="animate-spin" aria-hidden="true" />
        正在读取预览与解析结果…
      </div>
    )
  }
  if (previewError) {
    return (
      <div className="rounded-lg border border-red-400/25 bg-red-400/5 px-3 py-2.5 text-[11.5px] leading-5 text-red-300">
        预览读取失败：{previewError}
      </div>
    )
  }
  if (!preview) {
    return <div className="rounded-lg border border-dashed border-line px-3 py-3 text-[11.5px] text-tertiary">正在等待预览信息…</div>
  }
  if (preview.previewType === 'image' && preview.dataUrl) {
    return (
      <div className="rounded-lg border border-line bg-surface2/30 p-2">
        <img
          src={preview.dataUrl}
          alt={`${file.name} 预览`}
          className="mx-auto max-h-[260px] w-auto max-w-full rounded-md object-contain"
        />
      </div>
    )
  }
  if (preview.previewType === 'pending' || preview.previewType === 'processing') {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-sky-400/25 bg-sky-400/5 px-3 py-2.5 text-[11.5px] leading-5 text-sky-200">
        <Loader2 size={13} className="mt-0.5 shrink-0 animate-spin" aria-hidden="true" />
        <span>{preview.message ?? '正在解析文档内容，请稍候…'}</span>
      </div>
    )
  }
  if (preview.previewType === 'failed') {
    return (
      <div className="rounded-lg border border-red-400/25 bg-red-400/5 px-3 py-2.5">
        <div className="flex items-start gap-2 text-[11.5px] leading-5 text-red-300">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{preview.message ?? '文档解析失败'}</span>
        </div>
        <div className="mt-2">
          <SecondaryButton size="sm" icon={<RefreshCw size={12} aria-hidden="true" />} onClick={() => onRetryParse(file)}>
            重新解析
          </SecondaryButton>
        </div>
      </div>
    )
  }
  if (preview.previewType === 'unsupported') {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/5 px-3 py-2.5 text-[11.5px] leading-5 text-amber-200">
        <Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>{preview.message ?? '该格式暂不支持在线预览，请下载或使用系统程序打开。'}</span>
      </div>
    )
  }
  // text
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface2/30">
      {preview.content && preview.content.length > 0 ? (
        <pre className="max-h-[280px] overflow-auto whitespace-pre-wrap break-words px-3 py-2.5 font-sans text-[11.5px] leading-5 text-primary">
          {preview.content}
        </pre>
      ) : (
        <div className="px-3 py-3 text-[11.5px] text-tertiary">{preview.message ?? '文件内容为空'}</div>
      )}
      {preview.truncated ? (
        <div className="border-t border-line px-3 py-1.5 text-[10.5px] text-tertiary">内容较长，预览仅显示前一部分。</div>
      ) : null}
    </div>
  )
}

/** 右侧详情面板：真实元数据 + 受管文件预览 + 解析状态 + 版本记录 */
export function FileDetailPanel({
  currentFolder,
  selectedFile,
  folders,
  preview,
  previewLoading,
  previewError,
  versions,
  versionsLoading,
  onRetryParse,
  onAddVersion,
  onDownload,
  onOpenWithSystem,
  onLocateFile
}: FileDetailPanelProps): JSX.Element {
  if (selectedFile) {
    const folderPath = folderPathLabel(folders, selectedFile.folderId)
    return (
      <InfoCard
        padding="sm"
        title="文件详情"
        className="min-w-0 xl:sticky xl:top-0 xl:max-h-[calc(100vh-240px)] xl:overflow-y-auto"
        description="元数据与预览均来自资料库真实记录和受管存储。"
      >
        <div className="flex items-start gap-3 rounded-xl border border-line bg-surface2/40 p-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-brand/25 bg-brand-soft text-brand">
            {selectedFile.extension && ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg'].includes(selectedFile.extension.toLowerCase()) ? (
              <ImageIcon size={20} aria-hidden="true" />
            ) : (
              <FileText size={20} aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0">
            <div className="break-all text-[13px] font-semibold leading-5 text-primary">{selectedFile.name}</div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span className="v4-badge v4-badge-neutral font-mono text-[10.5px]">{fileTypeLabel(selectedFile.extension)}</span>
              <span className="v4-badge v4-badge-brand">{formatBytes(selectedFile.fileSize)}</span>
              <ParseStatusBadge status={selectedFile.parseStatus} />
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          <SecondaryButton size="sm" icon={<Download size={12} aria-hidden="true" />} onClick={() => onDownload(selectedFile)}>
            下载
          </SecondaryButton>
          <SecondaryButton size="sm" icon={<ExternalLink size={12} aria-hidden="true" />} onClick={() => onOpenWithSystem(selectedFile)}>
            系统打开
          </SecondaryButton>
          <SecondaryButton size="sm" icon={<Upload size={12} aria-hidden="true" />} onClick={() => onAddVersion(selectedFile)}>
            新版本
          </SecondaryButton>
          {selectedFile.folderId !== currentFolder?.id ? (
            <SecondaryButton size="sm" icon={<FolderOpen size={12} aria-hidden="true" />} onClick={() => onLocateFile(selectedFile)}>
              定位目录
            </SecondaryButton>
          ) : null}
        </div>

        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-secondary">
              <Info size={13} aria-hidden="true" />
              文件预览
            </span>
          </div>
          <PreviewBody
            file={selectedFile}
            preview={preview}
            previewLoading={previewLoading}
            previewError={previewError}
            onRetryParse={onRetryParse}
          />
        </div>

        <div className="mt-3">
          <DetailRow
            label="文件类型"
            value={fileTypeLabel(selectedFile.extension)}
            title={selectedFile.mimeType ?? fileTypeLabel(selectedFile.extension)}
          />
          <DetailRow label="文件大小" value={`${formatBytes(selectedFile.fileSize)}（${selectedFile.fileSize.toLocaleString()} 字节）`} />
          <DetailRow label="修改时间" value={formatDateTime(selectedFile.updatedAt)} />
          <DetailRow label="所在目录" value={folderPath} title={folderPath} />
          <DetailRow label="解析状态" value={parseStatusLabel(selectedFile.parseStatus)} />
          <DetailRow label="文件 ID" value={selectedFile.id} mono />
          <DetailRow
            label="校验值"
            value={`${selectedFile.checksum.slice(0, 20)}…`}
            mono
            title={`SHA-256：${selectedFile.checksum}`}
          />
        </div>

        <div className="mt-3 rounded-xl border border-line bg-surface2/20 p-2.5">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-secondary">
              <History size={13} aria-hidden="true" />
              版本记录
            </span>
            <span className="text-[10.5px] text-tertiary">共 {versions.length} 个版本</span>
          </div>
          <div className="mt-2">
            {versionsLoading ? (
              <LoadingState variant="skeleton" rows={2} />
            ) : versions.length === 0 ? (
              <div className="px-1 text-[11px] leading-5 text-tertiary">暂未读取到版本记录</div>
            ) : (
              <div className="space-y-1.5">
                {versions.map((version, index) => (
                  <div
                    key={version.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-line/70 bg-surface2/30 px-2 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[11.5px] text-primary">
                        <span className="font-mono">V{version.versionNumber}</span>
                        {index === 0 ? <span className="v4-badge v4-badge-brand text-[10px]">当前</span> : null}
                      </div>
                      <div className="mt-0.5 truncate text-[10.5px] text-tertiary">
                        {formatBytes(version.fileSize)} · {formatDateTime(version.createdAt)}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-tertiary" title={version.checksum}>
                      {version.checksum.slice(0, 8)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </InfoCard>
    )
  }

  if (currentFolder) {
    const path = getFolderPath(folders, currentFolder.id)
      .map((folder) => folder.name)
      .join(' / ')
    return (
      <InfoCard padding="sm" title="文件夹信息" className="min-w-0 xl:sticky xl:top-0" description="选择一个文件查看预览、解析状态与版本记录。">
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface2/40 p-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-brand/25 bg-brand-soft text-brand">
            <FolderOpen size={20} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-primary" title={currentFolder.name}>
              {currentFolder.name}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-tertiary" title={path}>
              {path}
            </div>
          </div>
        </div>
        <div className="mt-3">
          <DetailRow label="直属文件" value={`${currentFolder.directFileCount} 个`} />
          <DetailRow label="含子目录" value={`${currentFolder.totalFileCount} 个`} />
          <DetailRow label="创建时间" value={formatDateTime(currentFolder.createdAt)} />
          <DetailRow label="更新时间" value={formatDateTime(currentFolder.updatedAt)} />
        </div>
      </InfoCard>
    )
  }

  return (
    <InfoCard padding="sm" title="文件详情" className="min-w-0 xl:sticky xl:top-0">
      <EmptyState
        icon={<FileText size={20} />}
        title="选择一个文件查看详情"
        description="在文件列表或网格视图中点击任意文件，查看受管文件预览、解析状态与版本记录。"
      />
    </InfoCard>
  )
}