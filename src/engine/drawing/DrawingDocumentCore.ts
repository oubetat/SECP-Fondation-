import { DrawingDocument } from './DrawingTypes';

export class DrawingDocumentCore {
  constructor(public title?: string) {}

  getDocument(): DrawingDocument {
    return {
      id: 'DRW-CORE-001',
      revision: 'A',
      activeSheetId: 'SHEET-1',
      sourceModelId: 'MODEL-001',
      sourceRevision: 'REV-1',
      sheets: [
        {
          id: 'SHEET-1',
          size: 'A3',
          titleBlock: {
            drawingNumber: 'DRW-001',
            revision: 'A',
            author: 'Engineering System',
            material: 'Steel',
            sheetScale: '1:1',
            title: this.title ?? 'Technical Drawing',
          },
          revisionHistory: [
            {
              revision: 'A',
              description: 'Initial release',
              date: '2026-01-01',
            },
          ],
          views: [],
          dimensions: [],
          datums: [],
          gdtFrames: [],
          surfaceFinishes: [],
        },
      ],
    };
  }
}
