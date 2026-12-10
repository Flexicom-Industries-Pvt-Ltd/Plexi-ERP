-- Add distinct VALVOMATIC and ROLL_TRACE modules to Postgres enum Module
ALTER TYPE "Module" ADD VALUE IF NOT EXISTS 'VALVOMATIC';
ALTER TYPE "Module" ADD VALUE IF NOT EXISTS 'ROLL_TRACE';

-- Remove deprecated/unbuilt modules from RolePermission assignments
DELETE FROM "RolePermission"
WHERE "module"::text IN ('FINISHED_GOODS', 'QUALITY_CONTROL', 'MAINTENANCE', 'DISPATCH');
