"""Explicit two-arm gesture plans for independently generated stickers."""
HAND_PLANS = {}


def gestures(ids, text):
    for reaction in ids.split():
        HAND_PLANS[reaction] = text


gestures("hello bye evening", "Her right hand waves beside her face, palm toward viewer with one thumb and four naturally spaced fingers. Her left hand rests low beside her body. Only these two arm ends; no hand emerges from hair.")
gestures("thanks", "Two hands hold the same small heart, one on each lower side. Each grip joins exactly one wrist.")
gestures("received like", "Her right hand makes a clear thumbs-up: one raised thumb and four curled fingers. Her left hand rests low.")
gestures("there", "Two small hands rest on the upper edge she peeks over, one per wrist. No additional hands near her face.")
gestures("morning", "Exactly two arms stretch upward, ending in two simple naturally closed fists. No extra hands by the cheeks or torso.")
gestures("goodnight wake-up", "Both arms and hands are tucked under the blanket; no visible fingers, floating hands or pink hand-like blanket corners.")
gestures("sleepy", "Her head rests on two folded forearms on the table. The two attached relaxed hands are partly naturally hidden; do not add hands at the cheeks.")
gestures("water", "Her right hand holds the glass with a believable thumb-and-finger grip. Her left hand rests low beside her body.")
gestures("hard-work medicine", "Two hands offer one cup, one supporting its base and the other gripping its side. Exactly two wrists; do not add a third hand at the handle.")
gestures("hug welcome", "Exactly two arms open outward with two relaxed open palms in the same plane as the body. Avoid extreme foreshortening.")
gestures("cling jealous lonely scared", "Two hands grip ONLY the lower front sides of one pillow, one hand per forearm. The entire upper pillow edge is a clean continuous fabric silhouette: NO skin-colored loops, hidden fingertips, pale protrusions or additional grips at its top corners. The cheek simply rests behind the pillow.")
gestures("heart", "Only two hands form one heart: the two index fingers meet at the top and the two thumbs meet below; the remaining three fingers on each hand curl naturally. Clearly separate the two wrists and palms.")
gestures("miss", "Two hands hold the lower corners of one small empty picture frame. No other hands appear at the face or frame top.")
gestures("shy", "Two forearms lift two oversized sleeves partly over her blushing face; the two hands are naturally concealed inside those sleeves, without floating fingertips.")
gestures("happy cheer", "Two small closed fists are raised beside her cheeks, each connected to its own forearm. No hands or additional fists at the waist, chest or hair.")
gestures("yay", "Exactly two arms rise in celebration and end in two clear open palms, one thumb and four fingers per palm. No additional hands by the face.")
gestures("wow sad hmph confused silent cool tired company music", "Two relaxed arms end naturally beside the body or on the lap. Keep hands simple and low; the emotion is carried by the face, with no invented face-touching hands.")
gestures("cry", "Only two closed fists rub the eyes gently, one per forearm. No additional lower hands, palms or detached tear-shaped fingertips.")
gestures("angry", "Two forearms cross naturally before the torso, with each attached hand partly tucked under the opposite upper arm. No extra fists or wrists.")
gestures("please sorry excited", "Exactly two hands clasp in front of the chest, one left and one right, with believable overlap of palms and naturally hidden fingers. No other cheek fists or lower hands.")
gestures("think", "Her right index fingertip touches her chin, the other fingers curl naturally into the same palm. Her left hand rests low on her lap.")
gestures("amazing", "Only two small relaxed fists sit near the cheeks in delighted admiration, one per forearm. Do not add other open palms.")
gestures("arrange", "Two hands grip the lower side edges of one clipboard, with one clearly connected wrist at each side. No raised index finger, overlapping secondary palm or top-edge hand.")
gestures("work", "Both hands rest naturally on the laptop keyboard, one per forearm. The cup sits unsupported on the table; no hand holds it.")
gestures("slack", "Her left hand supports her chin. Her right index fingertip touches the fishbowl water, with the other four digits belonging to the same right palm. The bowl sits on the table; no hand grips it.")
gestures("study", "Two hands hold the lower outer corners of one open book, one per forearm. No finger or hand at the book top or face.")
gestures("eat", "Her left hand supports one bowl, and her right hand holds one spoon. No third hand, chopsticks or extra support grip.")
gestures("delicious", "Her left hand supports a small plate holding one cake slice. Her right hand holds a little fork. Each object has exactly its assigned hand.")
gestures("tea", "Both hands hold the same bubble-tea cup, one grip per side; she drinks through its straw without any extra pointing or cheek-touching hand.")
gestures("play", "Her left hand holds the travel-bag handle. Her right hand waves with one thumb and four fingers. No third hand supports the bag.")
gestures("okay", "Her right thumb and index fingertip form one small OK ring, while the other three fingers extend naturally. Her left hand rests low. No duplicated fingers inside the ring.")
gestures("wait", "One right palm is raised politely, with one thumb and four fingers. Her left hand rests low. No second raised right hand or detached palm.")
gestures("on-my-way sport", "Exactly two bent arms swing in a gentle running pose and end in two relaxed fists. Each fist joins one wrist.")
gestures("afternoon", "Her right hand holds the teacup handle with a clean believable grip. Her left hand rests on her lap; no third hand or unsupported extra grip under the cup.")
gestures("lunch", "Two hands offer one lunch box, one supporting each lower side. No additional reaching hand.")
gestures("umbrella", "Her right hand grips one umbrella handle. Her left hand rests beside her body. No extra fingers attached to the umbrella shaft.")
gestures("warm", "Two hands lightly hold the two scarf ends, one end per hand. Distinguish fabric folds from fingers and connect each palm to its own sleeve.")
gestures("rest", "Her right hand gestures gently palm-up toward the cushion and cup. Her left hand rests on her lap. The cup and cushion sit on the table; no hands hold them.")
gestures("love", "Exactly two hands rest together over her chest, with clear overlapping palms, naturally occluded fingers and two wrists. No additional hands beside the cheeks.")
gestures("pat", "Her right arm reaches only slightly forward with a gently open palm, one thumb and four clean fingers, in modest three-quarter perspective. Her left hand rests over her chest. No viewer hand, duplicate palm outline or exaggerated foreshortening.")
gestures("kiss laugh", "Her right hand rests lightly near her mouth, with naturally curled fingers. Her left hand rests low. No second lip-side palm.")
gestures("calm", "Her right hand rests over her chest and her left hand rests low on her lap. Only two attached hands.")
gestures("not-agree", "Only two forearms cross into one X before her chest, ending in two relaxed hands. Keep the two wrists separate and do not duplicate crossing palms.")
gestures("understand", "Only her right index finger points up, the other four digits curl naturally into the same palm. Her left hand rests low.")
gestures("celebrate", "Both hands hold one party popper, one gripping the cone and the other pulling its string. No extra waving or raised index hand.")
gestures("believe", "Her right fist rests over her chest, and her left hand rests beside her body. No extra fist near the face.")
gestures("battery", "Two relaxed arms lie beside the pillow, with hands naturally tucked out of view. No skin-colored pillow corners or floating hands.")
gestures("gaming", "Exactly TWO hands hold the game controller: left hand on left grip and right hand on right grip. Both thumbs rest on the controls. NO third hand, raised index finger, face-touching hand or extra grip.")


def generation_prompt(identity: str, reaction: str, caption: str, pose: str, reason: str) -> str:
    return f'''Use case: illustration-story
Asset type: ONE independently generated high-quality chat sticker, 1536x1536.
Input images: Image 1 is ONLY the character identity/costume reference. Image 2 is ONLY a chibi rendering/style reference. Do not copy their layout, pose, hands, other characters or any grid. Draw this sticker anew.
Subject: one 2.5-head chibi version of this exact character: {identity}. Preserve the face, hair, eye color, distinctive ornaments, costume colors and species features.
Reaction and expression: {pose}.
Exact arm-and-hand plan: {HAND_PLANS[reaction]}
Anatomy: exactly two arms in total, at most two visible hands. Trace every visible hand continuously through one wrist and forearm to one shoulder. Each human hand has one thumb and four fingers, with believable joints; naturally hidden fingers stay hidden. Simple closed chibi fists may conceal curled digits. Keep palms and digits large enough to draw clearly and separate them from hair, sleeves and props. No duplicated palms, extra/fused fingers, detached fingertips, reversed thumbs, extra wrists, ghost outlines, comb-like fingers or skin-colored decoration. Prefer the clear specified gesture over adding another gesture.
Style: refined premium anime chibi sticker, confident delicate linework with clean tapering, carefully separated soft hair strands and costume ruffles, subtle pastel cel shading, luminous expressive eyes and gentle blush. Consistent head-to-body ratio, detailed yet readable at chat size. Friendly and fully clothed.
Layout: a SMALL CENTERED DIE-CUT STICKER on a much larger pure white canvas. Draw one COMPLETE 2.5-head full-body or seated chibi figure, including its complete lower silhouette and feet (or the complete rounded blanket for the sleeping reaction). Both hands, all fingers, hair tips, species ears/horns/tail, props and the caption must fit entirely inside the central 70 percent of the canvas. Keep at least 15 percent entirely blank white canvas on ALL FOUR sides, including BELOW the feet. The caption and figure together occupy about 70 percent of the canvas height. Do not fill the canvas. Do not use a portrait crop, cut-off bust, edge-touching body or cropped foreground hand. Every extremity must remain completely visible inside the sticker silhouette; naturally hidden arms may stay hidden. No huge foreground hand or extreme perspective.
Text (verbatim): "{caption}". Place this one short simplified-Chinese caption above the character, clean and legible. No additional words or punctuation.
Quality requirement: {reason}
Constraints: ONE finished sticker per image, ONE character, ONE caption. No contact sheet, sprite sheet, panels, duplicates, split layouts, extra people, logos or watermarks.
'''
