-- Starting price hypotheses from the owner. Bounds: the director may move a price only inside [min,max].
INSERT INTO tariffs(code,name,kind,price_uzs,min_price_uzs,max_price_uzs,photos,styles,sort) VALUES
 ('MINI','MINI','photoshoot',49000,39000,69000,3,1,1),
 ('STANDARD','STANDARD','photoshoot',99000,79000,139000,10,3,2),
 ('PREMIUM','PREMIUM','photoshoot',199000,159000,279000,25,6,3),
 ('BEAUTY','BEAUTY','tryon',79000,59000,109000,8,4,4),
 ('PERSONAL_STYLE','PERSONAL STYLE','style',149000,119000,199000,12,4,5);

INSERT INTO styles(code,kind,title_ru,title_uz,title_en,prompt,sort) VALUES
 ('studio_portrait','photoshoot','Студийный портрет','Studiya portreti','Studio portrait','professional studio beauty portrait, soft key light, neutral seamless backdrop, natural skin texture, 85mm lens',1),
 ('business','photoshoot','Деловой портрет','Biznes portret','Business portrait','elegant corporate headshot, tailored blazer, modern office background softly blurred, confident natural expression',2),
 ('city_evening','photoshoot','Вечерний город','Kechki shahar','City evening','editorial street portrait at golden hour in a modern city, warm bokeh lights, elegant evening outfit',3),
 ('national_elegance','photoshoot','Национальная элегантность','Milliy nafosat','National elegance','elegant portrait in a refined modern dress with Uzbek ikat (adras) pattern details, soft natural light, tasteful styling',4),
 ('holiday','photoshoot','Праздничный образ','Bayramona obraz','Holiday look','festive celebratory portrait, elegant dress, warm soft lights, subtle sparkle, refined styling',5),
 ('wedding','photoshoot','Свадебный образ','To''y obrazi','Wedding look','bridal portrait, elegant white gown, soft romantic light, delicate veil, natural makeup',6),
 ('hair_bob','tryon','Каре','Kare soch','Bob haircut','same person with a sleek chin-length bob haircut, everything else unchanged',10),
 ('hair_long_waves','tryon','Длинные локоны','Uzun to''lqinli soch','Long waves','same person with long soft beach waves hairstyle, everything else unchanged',11),
 ('color_chestnut','tryon','Каштановый','Kashtan rang','Chestnut','same person with rich chestnut brown hair color, natural highlights, everything else unchanged',12),
 ('color_blonde','tryon','Тёплый блонд','Iliq blond','Warm blonde','same person with warm honey blonde hair color, everything else unchanged',13),
 ('makeup_nude','tryon','Нюдовый макияж','Nude makiyaj','Nude makeup','same person with natural nude makeup, soft matte skin, everything else unchanged',14),
 ('makeup_evening','tryon','Вечерний макияж','Kechki makiyaj','Evening makeup','same person with elegant evening makeup, defined eyes, berry lips, everything else unchanged',15),
 ('style_smart_casual','style','Smart casual','Smart casual','Smart casual','same person in a refined smart casual outfit, full body, neutral background',20),
 ('style_office','style','Офисный стиль','Ofis uslubi','Office style','same person in a modern elegant office outfit, full body, neutral background',21),
 ('style_evening','style','Вечерний наряд','Kechki libos','Evening wear','same person in an elegant evening dress, full body, neutral background',22),
 ('style_modest','style','Закрытый элегантный','Yopiq nafis uslub','Modest elegant','same person in an elegant modest long-sleeve outfit, full body, neutral background',23);
