import { AquaSenseStore } from './store.js';
import { IngestService } from '../modules/ingestion/ingestService.js';

function seed() {
  const store = new AquaSenseStore();
  const ingest = new IngestService(store);
  const summary = ingest.loadBaseline(true);
  console.log('Database seeded successfully:', JSON.stringify({ dbMode: store.dbMode, summary }, null, 2));
  store.close();
}

seed();
