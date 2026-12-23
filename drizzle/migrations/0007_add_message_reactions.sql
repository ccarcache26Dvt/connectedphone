CREATE TABLE public.message_reactions (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  reaction text NOT NULL CHECK (reaction IN ('like','funny','love','sad','excited','scared','angry','dislike')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_reactions TO authenticated;
GRANT ALL ON public.message_reactions TO service_role;
ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read message reactions" ON public.message_reactions FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));
CREATE POLICY "members add own message reactions" ON public.message_reactions FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()) AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));
CREATE POLICY "members update own message reactions" ON public.message_reactions FOR UPDATE TO authenticated USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()) AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));
CREATE POLICY "members remove own message reactions" ON public.message_reactions FOR DELETE TO authenticated USING (user_id = (select auth.uid()));
CREATE INDEX message_reactions_user_idx ON public.message_reactions(user_id);