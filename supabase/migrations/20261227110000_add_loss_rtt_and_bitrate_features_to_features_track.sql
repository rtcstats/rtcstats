ALTER TABLE "public"."features_track" ADD COLUMN packets_lost INTEGER;
ALTER TABLE "public"."features_track" ADD COLUMN packet_loss_percentage FLOAT;
ALTER TABLE "public"."features_track" ADD COLUMN average_round_trip_time FLOAT;
ALTER TABLE "public"."features_track" ADD COLUMN average_bitrate FLOAT;
