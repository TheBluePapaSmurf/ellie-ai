-- Hook angle of a post (the story angle the planner wrote it from); null = the template's own concept or a post from before angles.
ALTER TABLE "posts" ADD COLUMN "angle" TEXT;
