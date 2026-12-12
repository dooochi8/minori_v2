CREATE TABLE `user_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`home_favorite_app_ids` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "user_preferences_home_favorites_json" CHECK(json_valid("user_preferences"."home_favorite_app_ids") AND json_type("user_preferences"."home_favorite_app_ids") = 'array'),
	CONSTRAINT "user_preferences_updated_at" CHECK(length("user_preferences"."updated_at") = 24)
);
