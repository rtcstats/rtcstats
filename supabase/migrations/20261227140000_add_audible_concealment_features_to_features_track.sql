ALTER TABLE "public"."features_track" ADD COLUMN concealment_events INTEGER;
ALTER TABLE "public"."features_track" ADD COLUMN silent_concealed_samples INTEGER;
ALTER TABLE "public"."features_track" ADD COLUMN audible_concealment_percentage FLOAT;
