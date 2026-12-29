import {
  Archive,
  Box,
  File,
  FileCode,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  Presentation,
  Table,
  Type,
} from 'lucide-react';
import type {AttachmentKind} from '../types.ts';

export function FileAttachmentIcon({
  kind,
  className = 'w-5 h-5',
}: {
  kind: AttachmentKind;
  className?: string;
}) {
  switch (kind) {
    case 'image':
      return <ImageIcon className={className} />;
    case 'video':
      return <Film className={className} />;
    case 'audio':
      return <Music className={className} />;
    case 'model3d':
      return <Box className={className} />;
    case 'document':
      return <FileText className={className} />;
    case 'spreadsheet':
      return <Table className={className} />;
    case 'presentation':
      return <Presentation className={className} />;
    case 'code':
      return <FileCode className={className} />;
    case 'archive':
      return <Archive className={className} />;
    case 'font':
      return <Type className={className} />;
    default:
      return <File className={className} />;
  }
}
