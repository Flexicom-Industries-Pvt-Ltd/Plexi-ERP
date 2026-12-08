-- Additive Migration: Store gzipped rendered HTML snapshot for true document reprints in Document Control

ALTER TABLE "IssuedDocument"
  ADD COLUMN IF NOT EXISTS "documentHtmlGz" BYTEA;
